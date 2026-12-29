# 落雪音源（融合版）· Songloft 插件

> 将 **lx-music-mobile 音源运行时** 与 **音源猎手** 融合为一个 Songloft JS 插件：多平台搜索/发现、播放取链、歌词提供者、音源自动爬取检测/评分、定时更新与高分组自动导入。

<p>
  <img alt="version" src="https://img.shields.io/badge/version-1.0.1-blue">
  <img alt="license" src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue">
  <img alt="host" src="https://img.shields.io/badge/Songloft-%E2%89%A5%202.6.0-green">
</p>

![音源库界面](docs/screenshot-library.png)

## 界面预览

| 音源库 | 已导入系统 |
| --- | --- |
| ![音源库](docs/screenshot-library.png) | ![已导入系统](docs/screenshot-imported.png) |
| **定时任务** | **设置** |
| ![定时任务](docs/screenshot-schedule.png) | ![设置](docs/screenshot-settings.png) |

界面为移动端优先设计：顶部固定四按钮导航（发现 / 音源管理 / 定时任务 / 设置）、玻璃卡片、44px 触控目标；桌面端同样可用。

## 功能

### 发现（搜歌曲 / 按歌手搜歌 / 搜歌单）
- 「发现」页提供明确入口：顶部切换**搜歌曲 / 按歌手搜歌 / 搜歌单**，可选平台（均含「全部」聚合）。「按歌手搜歌」以歌手名为关键词搜歌并按歌手字段过滤，并非独立歌手接口。

![发现页](docs/screenshot-discover.png)

![歌单详情弹窗](docs/screenshot-playlist-modal.png)
- 搜歌曲可直接播放、单首/多选批量加入歌单；搜歌单可查看曲目，整单或勾选导入到已有歌单或新建歌单，重复歌曲自动跳过并报告成功/跳过/失败数。

### 音源管理与发现
- 支持 QQ / 网易云 / 酷狗 / 酷我 / 咪咕 平台的搜索、歌单、排行榜、歌曲详情与歌词接口。
- 宿主插件 API 位于 `/api/v1/jsplugin/lxmusic/api/*`：
  `/search`、`/search/topone`、`/hotsearch`、`/songlist/{tags,sorts,list,search,detail}`、`/leaderboard/{boards,list}`、`/music/url`、`/lyric-search`、`/songs/import`、`/playlists`、`/direct/lyric` 等。
- 支持一键启用/停用、自定义导入音源脚本、编辑、删除与导出 JSON 备份。

### 播放取链与自动换源
- 播放 / 下载码率可选：`128k`、`320k`、`flac`、`flac 24bit`（默认 `320k`）。
- 当前平台取链失败或超时时自动换源，`switchTimeoutSec`（1–30 秒）可调。
- 记录每个音源在各平台的近期成功率与耗时，按「成功率 + 耗时 + 静态评分」动态排序候选音源，失败音源自动降权并可恢复。
- 复用 QuickJS 沙箱环境（5 分钟缓存，失败/脚本变更时销毁），减少每次取链初始化脚本的开销。

### 歌词提供者
- 插件在 `onInit` 中调用 `songloft.lyrics.registerProvider()`，向 Songloft 宿主注册歌词提供者。
- 宿主请求远程歌曲歌词时调用 `/lyric-search`：并行查询各平台候选，按歌名、歌手、专辑、时长打分后抓取并解码，首选命中即返回。
- 结果带 30 分钟内存缓存与并发去重；支持 QQ / 网易 / 酷狗 / 酷我 / 咪咕歌词。

### 音源猎手
- 扫描内置 31 个社区音源仓库 + 自定义仓库，自动提取 `.js` 音源候选链接。
- 去重入库（`仓库::路径`），不会因重复爬取膨胀。
- 基础探活 → 疑似音源识别 → jsenv 沙箱深度检测（真实请求 + Range 探测 + 音频魔数校验）。
- 按评分排序、按平台筛选、分页与实时刷新，支持仅实测可用 / 仅音源 / 仅可访问 / 仅失效等筛选。
- 一键导入所选音源到系统（可覆盖原有列表或追加），自动记录系统音源 ID；支持编辑、启停、删除与一键撤回。
- 已导入页会合并并展示「系统已有」但未被猎手跟踪的音源，避免列表为空或看不到已有音源。

### 定时任务
- 执行计划支持：每天、每周（周一–周日）、每月（1–31 日，短月自动落到月末）、固定间隔小时。
- 可设置执行时间、最低评分、自动导入评分最高的前 N 个可用音源。
- 开启「覆盖已有音源」时，仅在本轮取得有效 Top N 后才清空旧列表并导入新结果，避免检测失败时清空现有音源。
- 页面展示上次/下次执行时间与最近一次执行日志。

### 设置
- 播放/下载码率、自动换源、换源超时。
- 爬取代理、raw 加速镜像、GitHub Token、深度检测开关与单轮上限。
- 仓库管理：内置仓库锁定，自定义仓库可粘贴 `owner/repo` 或完整 GitHub 地址。

## 安装

### 方式一：插件商店订阅

Songloft → 设置 → JS 插件管理 → 插件商店 → 管理订阅源 → 添加：

```
https://raw.githubusercontent.com/bingyi-liu/songloft-plugin-lxmusic/main/registry.json
```

### 方式二：手动上传

从本仓库的 `dist/` 下载 `lxmusic-fused-v1.0.1.jsplugin.zip`（或在 GitHub Releases 下载），在 Songloft 插件管理页上传并启用。

- 宿主要求：Songloft ≥ 2.6.0
- 权限：`storage`、`jsenv`、`inter-plugin`、`songs.write`、`playlists.read`、`playlists.write`（后三项用于发现页导入歌曲到歌单）
- 需要宿主已安装并启用落雪音源插件；智能音箱投放配合 `songloft-plugin-miot-lite` 使用。

## 开发与构建

```bash
npm install
node build.mjs        # 生成 main.js（内嵌 lx-music-mobile SDK + hunter + core）
npm test              # 运行 smoke + schedule/ranking 测试
```

打包 `.jsplugin.zip` 时需包含：

```
plugin.json  main.js  static/icon.svg  static/app.js  static/index.html
LICENSE  NOTICE  LICENSES-Apache-2.0.txt
```

项目结构：

```
src/core.js        宿主路由、音源调度、取链、歌词提供者、健康度排序
src/hunter.js      音源爬取/检测/评分、仓库管理、定时任务
src/sdk/           lx-music-mobile SDK 封装入口
src/vendor/        lx-music-mobile 平台模块（Apache-2.0）
src/shims/         宿主 QuickJS 环境适配层
static/            插件前端界面（index.html / app.js / icon.svg）
tests/             smoke.test.mjs、schedule_and_ranking.test.mjs
docs/              界面截图
```

## 配置与数据

- 运行时配置保存在插件存储；每次爬取/检测结果、已导入音源映射、健康度历史和定时任务状态均持久化。
- 若单轮爬取受 GitHub API 限速影响，可在「设置 → 网络 → GitHub Token」填入无权限的 Personal Access Token 提升至 5000 次/小时。
- 「设置 → 网络 → raw 加速镜像」可选 `https://ghproxy.net` 等镜像加速脚本下载；爬取代理可填本地代理地址。

## 致谢与许可

- 融合版插件：GPL-3.0-or-later，详见 [LICENSE](LICENSE)。
- 平台元数据与解码模块移植自 [bingyi-liu/lx-music-mobile](https://github.com/bingyi-liu/lx-music-mobile)（Apache-2.0），相关声明见 [LICENSES-Apache-2.0.txt](LICENSES-Apache-2.0.txt) 与 [NOTICE](NOTICE)。
- 音源猎手部分基于 [zlyon/lx-hunter](https://github.com/zlyon/lx-hunter) v1.4.22（GPL-3.0-or-later）。

## 免责声明

本插件仅提供音源管理、聚合搜索与播放链接解析的技术能力，不内置、不分发任何音乐内容。第三方音源脚本与音乐版权均归原权利人所有；请仅用于个人学习研究，遵守所在国家/地区的法律法规，因使用本插件产生的任何法律责任由使用者自行承担。
