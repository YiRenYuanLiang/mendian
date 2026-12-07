# 元良门店 · Android 客户端

一个原生 WebView 壳，加载门店管理系统网页版，默认指向公网固定域名。

## 基本信息

- 包名：`com.yuanliang.store`
- 默认服务器地址：`https://yuanliangkeji.ccwu.cc`（Cloudflare 固定域名隧道）
- `URL_VERSION = 3`：覆盖安装时会强制把已保存的地址切换为上面的默认地址
- 用户可在首次进入或设置面板中修改服务器地址（自动补全 `http://`），地址保存在 `SharedPreferences`
- 允许明文流量（HTTP）以便内网调试；连接失败会弹窗提示检查 WiFi / 地址 / 服务

## 目录结构

```
android-client/
├── app/
│   ├── build.gradle
│   └── src/main/
│       ├── AndroidManifest.xml
│       ├── java/com/yuanliang/store/MainActivity.java
│       └── res/                # 布局、drawable、图标（含自适应图标）
├── build.gradle                # 根构建脚本（AGP 8.6.1）
├── settings.gradle
├── gradle.properties
├── tools/gen_icon.py           # 图标生成脚本（Pillow，6x 超采样）
└── tunnel/setup-tunnel.ps1     # Cloudflare 隧道初始化脚本
```

## 构建

需要 JDK 17、Android SDK（platform 35 / build-tools 35）、Gradle 8.10.2。

```bash
# 在 android-client 目录下
JAVA_HOME=/path/to/jdk-17 ANDROID_HOME=/path/to/sdk \
  ./gradle-8.10.2/bin/gradle assembleDebug
```

产物：`app/build/outputs/apk/debug/app-debug.apk`（debug 签名，可直接安装）。

修改默认域名：编辑 `MainActivity.java` 顶部的 `DEFAULT_URL`，并递增 `URL_VERSION`（让覆盖安装生效）。

重新生成图标：安装 Pillow 后运行 `python tools/gen_icon.py`，会生成各密度方形图标与自适应图标前景。

## 公网访问

默认域名通过 Cloudflare named tunnel `yuanliang-store-cc` 指向本地 `http://localhost:3000`。隧道用 Windows 计划任务 `YuanliangCloudflareTunnel`（SYSTEM 账户，每 5 分钟看门狗）常驻。初始化脚本见 `tunnel/setup-tunnel.ps1`。

> 注意：release 签名密钥（`.jks`）与 cloudflared 凭证属于敏感文件，未纳入版本库，请自行保管。
