// 瀏覽器會停掉背景分頁的畫面更新，但 Worker 的計時器照常執行。
setInterval(() => postMessage(0), 1000 / 60);
