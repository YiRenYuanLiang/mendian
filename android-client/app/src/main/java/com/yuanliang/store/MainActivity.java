package com.yuanliang.store;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.Log;
import android.view.KeyEvent;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {

    private static final String TAG = "YuanliangApp";
    private static final String PREFS_NAME = "yuanliang_prefs";
    private static final String KEY_URL = "server_url";
    private static final String KEY_URL_VERSION = "url_version";
    private static final String KEY_LAN_URL = "lan_url";
    private static final String KEY_PREFER_LAN = "prefer_lan";
    private static final int URL_VERSION = 3;
    // 公网地址（Cloudflare 隧道），手机用流量也能访问
    private static final String DEFAULT_URL = "https://yuanliangkeji.ccwu.cc";
    // 局域网地址：店内 WiFi 下直连，延迟 ~10ms（公网隧道约 250-400ms）
    private static final String DEFAULT_LAN_URL = "http://192.168.1.19:3000";
    // 局域网探测超时：够慢就立刻回退公网，不拖慢启动
    private static final int LAN_PROBE_TIMEOUT_MS = 1500;
    /** 摄像头运行时权限请求码（Android 6+ 必须运行时申请）。 */
    private static final int CAMERA_PERMISSION_REQUEST = 1001;
    /**
     * 网页正在等待的摄像头权限请求。
     *
     * 系统权限弹窗是异步的：网页的 getUserMedia 触发 onPermissionRequest 时，
     * 系统权限可能还没授予。不能直接 deny（网页只会看到一句「未授权」，
     * 用户不知道要去哪开），所以先把 WebView 的请求存下来，
     * 等系统授权结果回来再 grant 或 deny。
     */
    private PermissionRequest pendingCameraRequest;

    private WebView webView;
    private View settingsPanel;
    private EditText urlInput;
    private ProgressBar progressBar;
    private TextView settingsFab;
    private String currentUrl;
    private long lastBackPress = 0;
    private UpdateManager updateManager;
    private final ExecutorService probeExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    /** 当前实际使用的地址（局域网或公网），用于展示与探测回退。 */
    private String activeUrl;
    /** 是否已尝试过局域网，避免失败后反复探测拖慢体验。 */
    private boolean lanProbed = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 根布局：FrameLayout 承载主体内容 + 悬浮设置按钮
        FrameLayout frame = new FrameLayout(this);
        frame.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        // 主体内容：设置面板 + WebView + 进度条
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT));

        // 设置面板（首次启动或点设置时显示）
        settingsPanel = getLayoutInflater().inflate(R.layout.settings_panel, null);
        urlInput = settingsPanel.findViewById(R.id.url_input);
        urlInput.setText(loadUrl());
        settingsPanel.findViewById(R.id.btn_connect).setOnClickListener(v -> connect());
        settingsPanel.findViewById(R.id.btn_check_update).setOnClickListener(
                v -> updateManager.checkForUpdateManual());
        settingsPanel.findViewById(R.id.btn_back).setOnClickListener(v -> backToWebView());
        TextView tvVersion = settingsPanel.findViewById(R.id.tv_version);
        tvVersion.setText("当前版本 " + BuildConfig.VERSION_NAME);
        root.addView(settingsPanel, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT));

        // WebView
        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT, 1f));
        setupWebView();
        root.addView(webView);

        // 进度条
        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 6));
        progressBar.setMax(100);
        root.addView(progressBar);

        frame.addView(root);

        // 悬浮设置按钮：右上角，随时可进入设置页（改地址 / 手动检查更新）
        settingsFab = new TextView(this);
        settingsFab.setText("⚙");
        settingsFab.setTextSize(18);
        settingsFab.setTextColor(0xFF2563EB);
        settingsFab.setGravity(Gravity.CENTER);
        settingsFab.setBackgroundResource(R.drawable.fab_settings_bg);
        settingsFab.setContentDescription(getString(R.string.settings_entry));
        int size = dp(40);
        FrameLayout.LayoutParams fabParams = new FrameLayout.LayoutParams(size, size);
        fabParams.gravity = Gravity.TOP | Gravity.END;
        fabParams.topMargin = dp(10);
        fabParams.rightMargin = dp(10);
        settingsFab.setLayoutParams(fabParams);
        settingsFab.setOnClickListener(v -> showSettings());
        frame.addView(settingsFab);

        setContentView(frame);

        // 摄像头权限不在这里申请：启动就弹窗，用户还没用到扫码，多半随手拒绝，
        // 而且拒绝后系统不再弹第二次。改为网页真正调 getUserMedia 时
        // 在 onPermissionRequest 里按需申请（见该方法）。

        // 顶部留出状态栏高度，让手机信号/电池等系统图标有地方显示。
        //
        // targetSdk 35（Android 15）起系统强制 edge-to-edge：窗口铺满全屏，
        // statusBarColor 被忽略，WebView 会直接顶到屏幕上沿，状态栏图标叠在页头上
        // （白底 + 白色图标 = 完全看不见）。这里主动把系统栏的 insets 转成内边距。
        //
        // 只处理顶部与左右：底部手势条已由网页侧的 env(safe-area-inset-bottom) 负责，
        // 两边都加会重复留白。
        ViewCompat.setOnApplyWindowInsetsListener(frame, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(bars.left, bars.top, bars.right, v.getPaddingBottom());
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(frame);

        // 已保存地址则直接加载
        if (TextUtils.isEmpty(loadUrl())) {
            settingsPanel.setVisibility(View.VISIBLE);
            webView.setVisibility(View.GONE);
            progressBar.setVisibility(View.GONE);
            settingsFab.setVisibility(View.GONE);
            return;
        }

        currentUrl = loadUrl();
        activeUrl = currentUrl;
        showWebView();
        // 先探测局域网再加载：店内 WiFi 约 10-30ms 即可命中直连；
        // 不在店内时最多等 LAN_PROBE_TIMEOUT_MS 后回退公网。
        probeExecutor.execute(() -> {
            String target = currentUrl;
            if (isPreferLan() && !lanProbed) {
                lanProbed = true;
                String lan = loadLanUrl();
                if (!TextUtils.isEmpty(lan) && !lan.equals(currentUrl) && isReachable(lan)) {
                    target = lan;
                    Log.i(TAG, "局域网可达，使用直连: " + lan);
                } else {
                    Log.d(TAG, "局域网不可达，使用公网: " + currentUrl);
                }
            }
            final String finalTarget = target;
            mainHandler.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                activeUrl = finalTarget;
                currentUrl = finalTarget;
                webView.loadUrl(finalTarget);
                if (!finalTarget.equals(loadUrl())) showLanHint();
                // 更新检测固定走公网，保证内外网都能拿到更新
                updateManager = new UpdateManager(this, loadUrl(), BuildConfig.VERSION_CODE);
                updateManager.checkForUpdate();
            });
        });
    }

    /**
     * 确保摄像头权限已授予。
     *
     * Android 6+（API 23）起，光在 Manifest 声明不够，必须运行时申请。
     * 没有这一步，WebView 里的 getUserMedia 一定失败 —— 这是 APP 内扫码
     * 完全不可用的直接原因之一。
     */
    private void ensureCameraPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        if (ContextCompat.checkSelfPermission(this, android.Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED) {
            return;
        }
        ActivityCompat.requestPermissions(this,
                new String[]{android.Manifest.permission.CAMERA},
                CAMERA_PERMISSION_REQUEST);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != CAMERA_PERMISSION_REQUEST) return;
        boolean granted = grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;

        // 把结果转回网页：网页的 getUserMedia 一直在等这个回调。
        PermissionRequest pending = pendingCameraRequest;
        pendingCameraRequest = null;
        if (pending != null) {
            if (granted) {
                pending.grant(pending.getResources());
            } else {
                pending.deny();
            }
        }

        if (granted) {
            Log.i(TAG, "摄像头权限已授予");
        } else {
            // 不阻断使用：扫码不可用，但扫码枪和手动输入仍可用
            Log.w(TAG, "摄像头权限被拒绝，扫码功能不可用");
            Toast.makeText(this, "未授予摄像头权限，扫码功能不可用（可用扫码枪或手动输入）",
                    Toast.LENGTH_LONG).show();
        }
    }

    /** 探测指定地址的 /api/health 是否正常响应。 */
    private boolean isReachable(String base) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(base + "/api/health");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(LAN_PROBE_TIMEOUT_MS);
            conn.setReadTimeout(LAN_PROBE_TIMEOUT_MS);
            int code = conn.getResponseCode();
            return code == HttpURLConnection.HTTP_OK;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** 提示已连上局域网直连（仅首次，避免打扰）。 */
    private void showLanHint() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (prefs.getBoolean("lan_hint_shown", false)) return;
        prefs.edit().putBoolean("lan_hint_shown", true).apply();
        Toast.makeText(this, "已连接店内网络，访问更快", Toast.LENGTH_SHORT).show();
    }

    private String loadLanUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String saved = prefs.getString(KEY_LAN_URL, "");
        return TextUtils.isEmpty(saved) ? DEFAULT_LAN_URL : saved;
    }

    private boolean isPreferLan() {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_PREFER_LAN, true);
    }

    private void saveLanUrl(String url) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_LAN_URL, url)
                .apply();
    }

    /** dp 转像素。 */
    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private void setupWebView() {
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setBuiltInZoomControls(true);
        ws.setDisplayZoomControls(false);
        // 静态资源带 immutable 长缓存头，优先用缓存可避免每次走隧道的 250ms+ 往返
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        ws.setUserAgentString(ws.getUserAgentString() + " YuanliangStore/1.0 (Android)");

        // 【摄像头黑屏的关键】WebView 默认要求「用户手势」才能播放媒体。
        // 摄像头预览靠 video.play() 触发，扫码时没有任何点击手势，
        // play() 会被直接拒绝 → 流已拿到但画面不显示 = 纯黑屏。
        // 扫码预览是静音视频，放开这个限制没有副作用。
        ws.setMediaPlaybackRequiresUserGesture(false);

        // 预加载优化：让 WebView 提前解析 DNS、预连接，减少首屏串行等待
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            webView.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    return false;
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                progressBar.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                Log.e(TAG, "页面加载失败: " + error.getDescription());
                if (request.isForMainFrame()) {
                    progressBar.setVisibility(View.GONE);
                    // 正在用局域网直连但加载失败（离开了店内 WiFi）：自动回退公网
                    String lan = loadLanUrl();
                    if (activeUrl != null && activeUrl.equals(lan) && !lan.equals(loadUrl())) {
                        Log.i(TAG, "局域网加载失败，回退公网");
                        activeUrl = loadUrl();
                        currentUrl = loadUrl();
                        view.loadUrl(loadUrl());
                        Toast.makeText(MainActivity.this,
                                "已离开店内网络，切换到公网访问", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    new AlertDialog.Builder(MainActivity.this)
                            .setTitle("连接失败")
                            .setMessage("无法连接服务器，请检查：\n1. 手机网络是否正常（WiFi 或流量）\n2. 服务器地址是否正确\n3. 电脑端服务与隧道是否运行")
                            .setPositiveButton("重新设置地址", (d, w) -> showSettings())
                            .setNegativeButton("重试", (d, w) -> webView.reload())
                            .show();
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                if (newProgress == 100) progressBar.setVisibility(View.GONE);
            }

            /**
             * 网页申请摄像头权限时必须由这里放行。
             *
             * 根因一：WebView 默认拒绝网页的 getUserMedia 请求，
             * 即使系统层面已经授予 CAMERA 权限，网页仍然拿不到画面。
             *
             * 根因二（黑屏的主因）：系统权限是异步弹窗的。这里若直接 deny，
             * 网页侧只会拿到 NotAllowedError，用户不知道要去哪开权限；
             * 所以要先把 WebView 的请求存下来，主动弹系统授权，
             * 等结果回来再 grant / deny。
             */
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                // 只放行摄像头，其他资源一律拒绝，避免网页申请麦克风/位置等
                boolean wantsCamera = false;
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                        wantsCamera = true;
                    }
                }
                if (!wantsCamera) {
                    request.deny();
                    return;
                }

                boolean systemGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                        || ContextCompat.checkSelfPermission(MainActivity.this,
                                android.Manifest.permission.CAMERA)
                        == PackageManager.PERMISSION_GRANTED;

                if (systemGranted) {
                    request.grant(request.getResources());
                    return;
                }

                // 系统权限还没给：存下网页的请求，弹系统授权，
                // 结果在 onRequestPermissionsResult 里处理。
                if (pendingCameraRequest != null) {
                    pendingCameraRequest.deny();
                }
                pendingCameraRequest = request;
                ensureCameraPermission();
            }
        });
    }

    private void connect() {
        String url = urlInput.getText().toString().trim();
        if (TextUtils.isEmpty(url)) {
            Toast.makeText(this, "请输入服务器地址", Toast.LENGTH_SHORT).show();
            return;
        }
        // 自动补协议
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            url = "http://" + url;
        }
        saveUrl(url);
        currentUrl = url;
        activeUrl = url;
        // 手动指定地址后不再自动探测局域网，尊重用户选择
        lanProbed = true;
        // 换了服务器地址，后续更新检测要指向新地址
        if (updateManager != null) updateManager.shutdown();
        updateManager = new UpdateManager(this, url, BuildConfig.VERSION_CODE);
        showWebView();
        webView.loadUrl(url);
        updateManager.checkForUpdate();
    }

    private void showWebView() {
        settingsPanel.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        settingsFab.setVisibility(View.VISIBLE);
    }

    private void showSettings() {
        urlInput.setText(loadUrl());
        // 已有地址时显示「返回应用」，首次启动则只能连接
        settingsPanel.findViewById(R.id.btn_back).setVisibility(
                TextUtils.isEmpty(loadUrl()) ? View.GONE : View.VISIBLE);
        // 显示当前实际连接方式，便于判断是否走了局域网直连
        TextView tvVersion = settingsPanel.findViewById(R.id.tv_version);
        String mode = (activeUrl != null && activeUrl.equals(loadLanUrl())
                && !activeUrl.equals(loadUrl())) ? "店内网络直连（快速）" : "公网访问";
        tvVersion.setText("当前版本 " + BuildConfig.VERSION_NAME + " · " + mode);
        settingsPanel.setVisibility(View.VISIBLE);
        webView.setVisibility(View.GONE);
        progressBar.setVisibility(View.GONE);
        settingsFab.setVisibility(View.GONE);
    }

    /** 从设置页回到已加载的页面，不重新加载，保留登录状态与浏览位置。 */
    private void backToWebView() {
        showWebView();
        // 保留当前实际使用的地址（局域网直连或公网），避免切回公网丢登录态
        String target = activeUrl != null ? activeUrl : loadUrl();
        if (currentUrl == null || !currentUrl.equals(target)) {
            webView.loadUrl(target);
            currentUrl = target;
        }
    }

    private String loadUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        int version = prefs.getInt(KEY_URL_VERSION, 1);
        String saved = prefs.getString(KEY_URL, "");
        // 首次安装或旧版本（局域网地址）覆盖安装时，强制切换到公网默认地址
        if (version < URL_VERSION || TextUtils.isEmpty(saved)) {
            String url = DEFAULT_URL;
            saveUrl(url);
            return url;
        }
        return saved;
    }

    private void saveUrl(String url) {
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_URL, url)
                .putInt(KEY_URL_VERSION, URL_VERSION)
                .apply();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (settingsPanel.getVisibility() == View.VISIBLE) {
                // 已配置过地址：返回键回到应用页面；首次启动才退出
                if (!TextUtils.isEmpty(loadUrl())) {
                    backToWebView();
                } else {
                    finish();
                }
                return true;
            }
            if (webView.canGoBack()) {
                webView.goBack();
                return true;
            }
            long now = System.currentTimeMillis();
            if (now - lastBackPress < 2000) {
                finish();
            } else {
                Toast.makeText(this, "再按一次退出", Toast.LENGTH_SHORT).show();
                lastBackPress = now;
            }
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (updateManager != null) {
            updateManager.shutdown();
        }
        if (probeExecutor != null) {
            probeExecutor.shutdownNow();
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
