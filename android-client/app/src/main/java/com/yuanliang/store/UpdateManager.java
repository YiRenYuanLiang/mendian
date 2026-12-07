package com.yuanliang.store;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.ProgressDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * APP 更新管理：检查版本、提示更新、下载安装包并调起系统安装器。
 *
 * 流程：请求 {baseUrl}/api/app/version → 比对 versionCode → 弹窗 →
 * 下载 {baseUrl}/api/app/download → FileProvider 授权 → ACTION_VIEW 安装。
 *
 * 线程模型：网络与文件 IO 全部放到单线程池，回调切回主线程。
 */
public class UpdateManager {

    private static final String TAG = "YuanliangUpdate";
    private static final String PREFS_NAME = "yuanliang_prefs";
    private static final String KEY_IGNORED_VERSION = "ignored_version_code";

    private final Activity activity;
    private final String baseUrl;
    private final int currentVersionCode;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public UpdateManager(Activity activity, String baseUrl, int currentVersionCode) {
        this.activity = activity;
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        this.currentVersionCode = currentVersionCode;
    }

    /** 启动时调用：静默检查，有新版本才弹窗。任何失败都只记录日志，不打扰用户。 */
    public void checkForUpdate() {
        executor.execute(() -> {
            try {
                JSONObject info = fetchVersionInfo();
                if (info == null) return;

                int latest = info.optInt("versionCode", 0);
                boolean force = info.optBoolean("forceUpdate", false);
                if (latest <= currentVersionCode) {
                    Log.d(TAG, "已是最新版本: " + currentVersionCode);
                    return;
                }
                // 非强制更新时，尊重用户「稍后」的选择
                if (!force && getIgnoredVersion() >= latest) {
                    Log.d(TAG, "用户已忽略该版本: " + latest);
                    return;
                }

                mainHandler.post(() -> showUpdateDialog(info, latest, force));
            } catch (Exception e) {
                Log.w(TAG, "检查更新失败（忽略）: " + e.getMessage());
            }
        });
    }

    /** 手动检查（设置页按钮）：无论是否已忽略都会弹窗，无新版本时提示「已是最新」。 */
    public void checkForUpdateManual() {
        final ProgressDialog checking = ProgressDialog.show(activity, "检查更新", "正在连接服务器…", true);
        executor.execute(() -> {
            try {
                JSONObject info = fetchVersionInfo();
                mainHandler.post(() -> {
                    checking.dismiss();
                    if (info == null) {
                        toast("检查更新失败，请稍后重试");
                        return;
                    }
                    int latest = info.optInt("versionCode", 0);
                    if (latest <= currentVersionCode) {
                        toast("已是最新版本");
                        return;
                    }
                    showUpdateDialog(info, latest, info.optBoolean("forceUpdate", false));
                });
            } catch (Exception e) {
                Log.w(TAG, "手动检查更新失败: " + e.getMessage());
                mainHandler.post(() -> {
                    checking.dismiss();
                    toast("检查更新失败，请稍后重试");
                });
            }
        });
    }

    /** 拉取版本信息。 */
    private JSONObject fetchVersionInfo() throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + "/api/app/version");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Accept", "application/json");

            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                Log.w(TAG, "版本接口返回: " + code);
                return null;
            }

            StringBuilder sb = new StringBuilder();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) != -1) {
                    sb.append(new String(buf, 0, n, "UTF-8"));
                }
            }
            return new JSONObject(sb.toString());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 展示更新弹窗。 */
    private void showUpdateDialog(JSONObject info, int latest, boolean force) {
        if (activity.isFinishing() || activity.isDestroyed()) return;

        String versionName = info.optString("versionName", String.valueOf(latest));
        StringBuilder msg = new StringBuilder();
        msg.append("发现新版本 ").append(versionName).append("\n\n");

        JSONArray changelog = info.optJSONArray("changelog");
        if (changelog != null) {
            for (int i = 0; i < changelog.length(); i++) {
                msg.append("· ").append(changelog.optString(i)).append("\n");
            }
        }

        AlertDialog.Builder builder = new AlertDialog.Builder(activity)
                .setTitle("版本更新")
                .setMessage(msg.toString().trim())
                .setCancelable(!force)
                .setPositiveButton("立即更新", (d, w) -> {
                    String downloadUrl = info.optString("downloadUrl", "");
                    if (downloadUrl.isEmpty()) {
                        downloadUrl = baseUrl + "/api/app/download";
                    }
                    downloadAndInstall(downloadUrl);
                });

        if (!force) {
            builder.setNegativeButton("稍后", (d, w) -> saveIgnoredVersion(latest));
        }

        builder.show();
    }

    /** 下载 APK 并调起安装器。 */
    private void downloadAndInstall(String downloadUrl) {
        final ProgressDialog progress = new ProgressDialog(activity);
        progress.setTitle("下载更新");
        progress.setMessage("正在下载安装包…");
        progress.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);
        progress.setMax(100);
        progress.setProgress(0);
        progress.setCancelable(false);
        progress.show();

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                File target = new File(activity.getExternalCacheDir(), "yuanliang-update.apk");
                URL url = new URL(downloadUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(true);

                int code = conn.getResponseCode();
                if (code != HttpURLConnection.HTTP_OK) {
                    throw new Exception("下载失败: HTTP " + code);
                }

                long total = conn.getContentLengthLong();
                long downloaded = 0;
                byte[] buf = new byte[8192];
                int n;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(target)) {
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        downloaded += n;
                        if (total > 0) {
                            final int pct = (int) (downloaded * 100 / total);
                            mainHandler.post(() -> progress.setProgress(pct));
                        }
                    }
                }

                final File apk = target;
                mainHandler.post(() -> {
                    progress.dismiss();
                    installApk(apk);
                });
            } catch (Exception e) {
                Log.e(TAG, "下载更新失败: " + e.getMessage());
                mainHandler.post(() -> {
                    progress.dismiss();
                    toast("下载失败，请检查网络后重试");
                });
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    /** 用 FileProvider 授权调起系统安装器。 */
    private void installApk(File apk) {
        try {
            Uri uri;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                uri = FileProvider.getUriForFile(
                        activity,
                        activity.getPackageName() + ".fileprovider",
                        apk);
            } else {
                uri = Uri.fromFile(apk);
            }

            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
        } catch (Exception e) {
            Log.e(TAG, "调起安装器失败: " + e.getMessage());
            toast("安装失败，请手动安装");
        }
    }

    private int getIgnoredVersion() {
        SharedPreferences prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getInt(KEY_IGNORED_VERSION, 0);
    }

    private void saveIgnoredVersion(int versionCode) {
        activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putInt(KEY_IGNORED_VERSION, versionCode)
                .apply();
    }

    private void toast(String msg) {
        if (!activity.isFinishing()) {
            Toast.makeText(activity, msg, Toast.LENGTH_SHORT).show();
        }
    }

    /** 页面销毁时释放线程池，避免泄漏。 */
    public void shutdown() {
        executor.shutdownNow();
    }
}
