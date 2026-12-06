---
title: "一言"
published: 2025-05-17T09:49:00+08:00
updated: 2026-12-06T18:01:34+08:00
draft: false
description: "每日一言 获取中... 每日诗句 正在加载今日诗词...."
image: ""
tags: []
category: "一些小玩意"
categorySlug: "gadgets"
pinned: true
hideOnHome: false
hideInRss: false
---

# 每日一言

<p id="hitokoto">
  <a href="#" id="hitokoto_text">获取中...</a>
</p>
<script>
  fetch('https://v1.hitokoto.cn')
    .then(response => response.json())
    .then(data => {
      const hitokoto = document.querySelector('#hitokoto_text')
      hitokoto.href = `https://hitokoto.cn/?uuid=${data.uuid}`
      hitokoto.innerText = data.hitokoto
    })
    .catch(console.error)
</script>

# 每日诗句

<span id="jinrishici-sentence">正在加载今日诗词....</span>
<script src="https://sdk.jinrishici.com/v2/browser/jinrishici.js" charset="utf-8"></script>
