/**
 * APP 版本发布配置。
 *
 * 发版流程：把新 APK 放到 APK_DIR（见 download 路由），然后改这里的
 * versionCode / versionName / changelog，最后重新部署服务端即可。
 * 客户端启动时会请求 /api/app/version 比对 versionCode。
 */
export const APP_VERSION = {
  /** 必须与 APK 的 versionCode 一致；客户端只在大版本号更大时提示更新 */
  versionCode: 7,
  /** 展示给用户的版本名 */
  versionName: '1.4.2',
  /** 更新说明，按行展示在更新弹窗里 */
  changelog: [
    '销售开单支持定金/尾款、赠品、以旧换新与多人业绩分配',
    '退货退款自动冲销提成并保留历史记录',
    '报表新增实收/未收/优惠、费用构成与门店经营利润',
    '修复凌晨时段日期显示为前一天的问题',
  ],
  /** 是否强制更新：为 true 时客户端不提供「稍后」选项 */
  forceUpdate: false,
  /** APK 文件名（位于 APK_DIR 下） */
  fileName: 'yuanliang-store-latest.apk',
}

/**
 * APK 文件所在目录。
 * 放在项目目录之外，避免被 git 跟踪（APK 体积大且含签名）。
 * 可用环境变量 APP_APK_DIR 覆盖。
 */
export const APK_DIR = process.env.APP_APK_DIR || 'D:/android-build/dist'
