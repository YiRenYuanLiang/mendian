# 元良科技手机门店经营管理系统

自用的多门店手机零售经营管理系统：商品与设备档案、采购入库、扫码开单、库存调拨盘点、财务收支、报表分析、员工协同与权限审计。

- **仓库**：https://gitee.com/yuanliangkeji/yuanliang-store-management （私有）
- **线上形态**：Windows 服务 `YuanliangApp`（Next.js 生产模式）+ PostgreSQL 17，端口 3000

---

## 一、功能模块

| 分组 | 功能 |
|---|---|
| 工作台 | 今日与本月关键指标、待办预警 |
| 商品与库存 | 商品档案、设备档案（IMEI）、供应商、采购订单、扫码入库、库存台账、库存流水、门店调拨、库存盘点 |
| 销售 | 销售开单（支持扫码）、销售订单、客户档案、销售统计、提成记录、提成规则 |
| 财务 | 财务总览、资金账户、日常收支、收支流水、应收管理、应付管理、收银对账、费用分类 |
| 报表 | 经营看板、销售报表、利润分析、库存分析、员工业绩、门店对比、日志与问题统计 |
| 运营商 | 业务登记（号卡/合约机/宽带/话费充值）、返利台账、套餐字典 |
| 协同 | 工作日志、问题处理、知识库 |
| 系统 | 用户管理、角色权限、门店管理、操作日志 |

### 特色能力

- **扫码作业**：扫码枪连续扫描、摄像头扫码、手动输入三种方式；扫码入库与扫码开单都做 IMEI 批量预检。
- **IMEI 全局唯一**：15 位纯数字，`imei` 与 `imei2` 交叉校验（任意字段撞库中任意字段即拒绝），校验在事务内执行。
- **门店数据隔离**：非超级管理员只能看到授权门店的数据，列表、详情、创建、修改全链路校验。
- **单据打印**：销售单、采购单、盘点单、调拨单可直接打印（`/print/[type]/[id]`）。
- **运营商业务**：四类业务统一登记，收款自动入账、按规则计提员工提成、预计返利自动生成台账；返利到账核销支持部分到账并写财务流水。
- **操作审计**：关键写操作留痕（操作人、IP、User-Agent、变更内容）。

---

## 二、技术栈

| 层 | 选型 |
|---|---|
| 框架 | Next.js 16.5（App Router）+ React 19.3 + TypeScript |
| 样式 | Tailwind CSS 4.3，仿 iOS 设计体系（系统色、连续圆角、毛玻璃材质） |
| 数据库 | PostgreSQL 17 + Prisma 6.19（45 个模型） |
| 校验 | Zod（接口入参）、自定义业务校验（IMEI、金额、门店范围） |
| 图标 | lucide-react |
| 运行环境 | Node.js 22，Windows Server / Windows 10+ |

金额一律以「分」为单位做整数运算，避免浮点误差。

---

## 三、目录结构

```
src/
  app/
    (app)/            登录后的业务页面（39 个），按侧栏分组组织
    api/              72 个接口路由（REST 风格）
    login/            登录页
    print/[type]/[id] 单据打印页
  components/
    app-shell.tsx     侧栏、顶栏、面包屑、移动端抽屉
    ui/               通用组件（button/card/table/alert/badge/sheet/segmented/list…）
  lib/
    auth.ts           会话鉴权、权限判定、门店范围过滤
    db.ts             Prisma 客户端
    imei.ts           IMEI 全局唯一性校验
    imei-format.ts    IMEI 规范化与格式校验
    money.ts          金额换算（分）
    claims.ts         应收应付业务逻辑
    print-data.ts     单据打印数据加载
    audit.ts          操作审计写入
prisma/
  schema.prisma       数据模型
  migrations/         迁移记录
  seed.ts             初始化权限点、角色、门店、分类字典、老板账号
scripts/
  install-service.ps1 / uninstall-service.ps1   注册/卸载 Windows 服务
  start-db.ps1 / pg-common.ps1                  数据库启动与连接辅助
  backup-db.ps1 / verify-backup.ps1 / restore-db.ps1 / sync-offsite.ps1   备份、校验、恢复、异地同步
  register-backup-task.ps1 / register-offsite-task.ps1                   计划任务注册
docs/                 项目文档（见第七节）
storage/              附件存储（按类型/年月分目录）
```

---

## 四、架构说明

### 数据隔离（单库多租户）

所有门店共用一个数据库，业务表通过 `storeId` 区分门店（45 个模型中 23 个带 `storeId`）。

- 登录后 `getAuthContext()` 一次性加载用户角色、权限点、授权门店列表（`storeIds`，超级管理员为 `null` 表示全门店）。
- 列表查询用 `storeScopeFilter(ctx)` 拼过滤条件；按 ID 操作的接口用 `assertStoreAccess(ctx.storeIds, record.storeId)` 校验归属。
- **超级管理员**（角色码 `BOSS` / `SYS_ADMIN`）不受门店限制。

当前门店规模下，单库 + `storeId` 索引足以支撑。若门店数量增长到百级以上，再评估读写分离或分库分表。

### 权限模型

`用户 → 角色 → 权限点` 三层，另有 `用户 → 授权门店` 独立控制数据范围。

- 页面用 `requirePageAuth(权限码)` 守卫（未登录跳登录页，无权限跳 `/forbidden`）。
- 接口用 `requireApiAuth(权限码)` 守卫（401 未登录 / 403 无权限）。
- 关键写操作通过 `writeAudit()` 落审计表。

### 会话

Cookie 存随机令牌，服务端只存 SHA-256 哈希（`sessions.token_hash`）。支持撤销单会话与全部会话（员工离职、重置密码时调用）。

### 金额与数量

- 金额在数据库中用 `Decimal(18,2)`，前端运算统一转「分」做整数加减。
- 库存变动与财务流水在同一个事务内写入，保证账实一致。

---

## 五、本地开发

### 前置条件

- **Node.js 22**（版本已锁定：`.nvmrc` + `package.json` 的 `engines`；用 nvm-windows 时 `nvm use` 会自动读取）
- **PostgreSQL 17**（本机 `127.0.0.1:5432`）
- 项目根目录 `.env`（从 `.env.example` 复制后填写）：只需 `DATABASE_URL`
  - `SESSION_SECRET` **已废弃**，不再需要；其余可选配置见 `.env.example` 注释
  - `BOSS_PASSWORD` 不是 `.env` 常驻项，而是**首次执行 seed 时的临时环境变量**（见下方）

### 启动

```powershell
# 1) 启动数据库（已注册为服务时无需此步）
.\scripts\start-db.ps1

# 2) 安装依赖
npm ci

# 3) 应用迁移（仅首次）
npm run db:deploy

# 4) 写入基础数据（仅首次；BOSS_PASSWORD 为一次性临时变量，不写入仓库）
$env:BOSS_PASSWORD = "你的初始密码"
npm run db:seed

# 5) 启动开发服务器
npm run dev
```

浏览器打开 http://localhost:3000 ，用 `boss` + 你设置的 `BOSS_PASSWORD` 登录（首次登录会强制改密）。

> **换电脑从零搭建**（装 Node/PG、配置路径、初始化数据库、常见坑）请见
> `docs/06-换电脑开发环境搭建.md`。

健康检查：`http://localhost:3000/api/health` 返回 `{"status":"ok","database":"connected",...}`。

### 常用命令

```powershell
npm run typecheck                # 类型检查
npm run lint                     # 代码检查
npm run build                    # 生产构建
npm run verify                   # 一键跑完上面三项（提交前建议执行）
npx prisma migrate status        # 查看迁移状态
npx prisma migrate dev --name X  # 改完 schema 后新建迁移
```

---

## 六、生产部署

线上以 Windows 服务方式运行（WinSW 包装 `next start`），数据库为独立服务。

### 部署步骤

```powershell
# 1) 拉取最新代码并安装依赖
git pull
npm ci

# 2) 上线前全量备份数据库
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-db.ps1

# 3) 应用数据库迁移（有迁移时才需要）
npm run db:deploy

# 4) 生产构建
npm run build

# 5) 重启服务（需管理员身份）
Restart-Service YuanliangApp
```

首次部署需先注册服务：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-service.ps1
```

### 部署注意

- **构建会覆盖 `.next`**，而运行中的服务直接读取该目录。重新构建后**必须重启服务**新版本才生效；尽量选营业外时间操作。
- **重启服务需要管理员权限**，`Restart-Service YuanliangApp` 在普通权限下会报「无法打开服务」。
- 验证新版本是否生效：访问 `/api/health` 应为 200；新加的页面路由应返回 307（跳转登录）而不是 404。
- 服务日志：`scripts/service/YuanliangApp.err.log`（开启文件日志后）。

### 备份与恢复

```powershell
# 手动全量备份（默认 D:\backup\yuanliang，保留 30 天）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\backup-db.ps1

# 校验最新备份（真实恢复到临时库 + 逐表比对）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-backup.ps1

# 恢复到测试库（安全）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\restore-db.ps1 -BackupFile <备份目录>\*.dump
```

> 恢复生产库必须先停应用，并显式加 `-AllowOverwriteProduction`。

---

## 七、文档索引

| 文档 | 内容 |
|---|---|
| `docs/00-项目诊断与架构设计.md` | 项目背景、现状诊断、架构设计与模块划分 |
| `docs/03-启动与运维手册.md` | 环境概览、开发启动、生产部署、备份恢复、权限与审计要点、排查清单、已知限制 |
| `docs/04-变更记录.md` | 按日期记录的完整变更历史与验证结果 |
| `docs/05-安全修复上线清单.md` | 安全修复专属上线步骤、验证项、回滚方案 |
| `docs/06-换电脑开发环境搭建.md` | **换电脑从零搭建**：装 Node/PG、配置环境变量、初始化数据库、硬编码路径说明、常见坑 |
| `docs/待确认问题清单.md` | 待决策的问题 |
| `desktop/构建说明.md` | 桌面版（Electron + 嵌入式 PG）四步复现打包流程 |
| `desktop/安装说明.md` | 桌面版最终用户安装与数据目录说明 |

---

## 八、已知限制

- 摄像头扫码依赖浏览器原生 `BarcodeDetector`，仅在 HTTPS 或 localhost 下可用，Safari / Firefox 不支持（会自动退回扫码枪或手动输入）。
- 界面为简体中文硬编码，暂无国际化方案。
- 暂未提供 OpenAPI 文档；对外对接（ERP、小程序）前需补充接口说明。
- 仓库暂无自动化测试，CI 仅执行类型检查、代码检查与生产构建。
