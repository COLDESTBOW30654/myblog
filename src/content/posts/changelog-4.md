---
title: "2026-07-30 网站更新日志"
published: 2026-07-30T02:05:00+08:00
updated: 2026-12-06T15:15:58+08:00
draft: false
description: "2026-07-30更新日志 🌐 网页前端 (Frontend / Dashboard) 首页板块重构 参考某神秘友链的网站，改了一下首页的板块，于是增加了一个在线设备功能，后续可能会将音乐播放器迁移到这来 在线设备排序置顶 优化 js/main.js 和 index.html 的渲染逻辑，现在拉取"
image: ""
tags:
  - "网站优化"
  - "新增功能"
category: "更新日志"
categorySlug: "changelog"
pinned: false
hideOnHome: false
hideInRss: false
---

# 2026-07-30更新日志


1. **彻底隐藏后台 (Anti-Kill)**
1. **首页板块重构**
   * 参考某神秘友链的网站，改了一下首页的板块，于是增加了一个在线设备功能，后续可能会将音乐播放器迁移到这来
2. **在线设备排序置顶**
2. **前台应用精准抓取 (MIUI 防误判)**
   - 彻底重构 `ShijianAccessibilityService` 的事件逻辑。放弃被动监听易触发幽灵事件的 `packageName`。
### 🖥️ 服务端 API (shijian)
   - 增加包名黑名单过滤：主动屏蔽 `com.miui.home` (系统桌面) 和 `com.android.systemui` (通知栏/小白条/音量面板) 的抢焦事件，确保诸如微信等真实应用状态不被中断。
3. **高频保活心跳包 (3-Second Heartbeat)**
   - 在无障碍服务中引入独立定时器（Timer），在亮屏状态下每隔 3 秒主动采集当前前台包名，并向服务器全速发射心跳包，杜绝了“长时间不切换应用导致掉线”的 BUG。
