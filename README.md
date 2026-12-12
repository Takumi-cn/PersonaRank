# PersonaRank

**本地运行的心理自评工具** · 三份公有领域量表 · 全程离线 · 不联网、不上传、不需要账号

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Android-blue.svg)]()
[![Tauri](https://img.shields.io/badge/Tauri-2.x-24C8DB.svg)](https://tauri.app)
[![Rust](https://img.shields.io/badge/Rust-1.77%2B-orange.svg)](https://www.rust-lang.org)

---

## 这是什么

PersonaRank 是一个**完全离线**的心理自评工具，把三份公有领域的量表装进一个本地应用里，答完即可出分、可导出 Excel。

| 量表 | 全称 | 题量 | 测什么 |
|---|---|---|---|
| **大五人格** | IPIP-BFFM-50 | 50 | 外向性、宜人性、尽责性、情绪稳定性、开放性 |
| **性格优势** | IPIP-VIA-R-96 | 96 | 24 项性格优势（判断力、毅力、好奇心…） |
| **状态自评** | DASS-21 | 21 | 抑郁、焦虑、压力三个维度的近期状态 |

一次测评共 **167 题**。三份量表的题目在开始时会混成一套连续题序，界面上不显示「第几部分」，避免答题者被分区暗示影响作答；结果仍按三份量表**分别计分、分别展示**。

## 核心特性

- **一次混排**：167 题连续作答，题目顺序按会话种子打乱，同一批人拿到的顺序也各不相同。
- **1–4 人并行**：多人模式下在同一窗口内并排多栏（每栏如一部手机），各自独立答题、独立进度、独立出结果。
- **班级与数据**：每批测评归属一个「班级」，学生输入学号；答完一人立即落盘。「导出 Excel」只导当前班级，不会混入历史班级数据；忘记导出也没关系，重开后可「继续本班」接着导。
- **管理密码**：首启强制设置；密码只存 PBKDF2-SHA256（15 万次迭代 + 随机盐）哈希，不存明文；导出前需二次验证；生成一次性恢复码用于找回。
- **自动锁屏**：手动锁定或 8 分钟无操作自动锁定，锁屏不丢失当前答题进度。
- **大屏触控友好**：多人并排时选项落在站立可达区间，按钮高度随窗口缩放；每栏可一键「遮住」保护隐私。
- **零网络**：计分、存储全在本机，无任何请求外发。

## 下载

前往 [**Releases**](../../releases) 下载现成安装包：

| 平台 | 文件 | 说明 |
|---|---|---|
| Windows 10/11 x64 | `PersonaRank-1.0.0-Setup.exe` | 免管理员权限，装到当前用户目录，自动建桌面快捷方式 |
| Android 8.0+ | `PersonaRank-1.0.0-android.apk` | 已签名，含 arm64-v8a / armeabi-v7a / x86_64 |

> Windows 端首次启动需要系统自带的 **WebView2**（Win10 1803+ 与 Win11 默认已装；缺失时安装包会自动下载运行时）。

## 从源码运行

环境要求：**Node.js 18+**、**Rust 1.77+**、Windows 上需 MSVC 或 mingw 工具链。

```bash
npm install
npm run tauri dev      # 开发模式（热更新）
npm run tauri build    # 打 Windows 安装包（NSIS）
```

产物：`src-tauri/target/release/bundle/nsis/PersonaRank_1.0.0_x64-setup.exe`

## 构建 Android 版

Tauri 2 支持移动端，需要额外准备：

- **JDK 17**
- **Android SDK**：`platforms;android-34`、`build-tools;34.0.0`、`platform-tools`
- **NDK**：`27.0.12077973`
- Rust 目标：`rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`

```bash
npm install
npx tauri android init      # 首次生成 src-tauri/gen/android
npx tauri android build --apk
```

产物：`src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk`，用 `apksigner` 签名后即可安装。

### 两个实际踩过的坑

1. **工程路径不要含中文**。`gcc/ld` 在 Windows 上处理非 ASCII 路径会找不到 `.o`，表现为链接阶段一堆 `cannot find ...rcgu.o`。把源码放到纯英文路径下再编译。
2. **`desktop_dir()` 是桌面端专属 API**。导出功能里若直接调用，Android 目标会编译失败：

   ```rust
   #[cfg(desktop)]
   let base = app.path().desktop_dir().map_err(|e| e.to_string())?;
   #[cfg(mobile)]
   let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
   let dir = base.join("PersonaRank 导出");
   ```

   本仓库的 `src-tauri/src/lib.rs` 已按平台条件编译，桌面端导出到桌面、移动端导出到应用数据目录。

## 技术栈

- **Tauri 2**：Windows 上用系统 WebView2 渲染，Android 用系统 WebView
- **Rust**：全部计分逻辑以纯函数实现于 `src-tauri/src/lib.rs`，Excel 由 `rust_xlsxwriter` 生成
- **前端**：Vanilla TypeScript + Vite，无框架依赖；界面为暖纸色 + 宋体衬线标题 + 1px 细描边 + 单一陶土色强调，无系统边框、标题栏自绘

## 目录结构

```
src/
  main.ts          界面与状态机（首页 → 答题 → 汇总）
  styles.css       设计系统
  data/            三份题库与维度文案
  lib/score.ts     调用 Rust 计分命令（浏览器预览时用同规则本地实现）
src-tauri/
  src/lib.rs       计分、Excel 导出、密码哈希等 Rust 侧实现
  tauri.conf.json  窗口、打包、标识符配置
  icons/           应用图标
```

## 数据与隐私

- 所有作答数据保存在本机应用数据目录，**不上传任何服务器**；
- 导出的 Excel 由你在本机选择位置生成；
- 卸载应用会一并删除本地数据，**请先导出**；
- 密码以 PBKDF2-SHA256 哈希存储，忘记密码只能靠恢复码重置。

## 许可证

代码以 [MIT](LICENSE) 许可发布。

三份量表均为**公有领域**工具（IPIP 系列与 DASS-21 的使用条款见各自原始发布方），本仓库不主张对量表条目本身的著作权。

## 免责声明

本工具用于自我了解与教学参考，**不构成心理诊断、医疗建议或临床评估**。如需专业帮助，请咨询有资质的心理或医疗机构。
