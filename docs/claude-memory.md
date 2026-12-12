# Claude 同步記憶體調查

檢查日期：2026-12-12，Asia/Taipei。修正版本：Chrome extension 1.1.0。

## 已確認與尚未確認的部分

使用者回報長時間同步後接近 2 GB。舊版 1.0.1 每分鐘 `tabs.reload()`，保留整個 Claude SPA；同步成功、失敗或停止後都沒有主動卸載它。把獨立視窗縮到最小，頁籤仍屬於 active，因此不能靠最小化保證釋放記憶體。這是已確認的資源管理缺口，尚不足以證明網站或擴充功能有特定的 heap leak。

檢查時本機服務紀錄顯示 09:16–09:36 約每分鐘成功更新，最後一筆 Claude 用量顯示紀錄為 09:42:04。09:42 的程序快照中，最大 Chrome renderer 的 RSS 約 1,040,000 KiB，但沒有證據把該 PID 歸屬到 SmartScreen。可見 Chrome 設定檔已沒有原同步用量頁，工作管理員搜尋 SmartScreen 也沒有對應工作。另有名稱為「擴充功能：Claude」的工作，這不是名稱為「SmartScreen Claude 用量同步」的自製同步擴充功能，不應混為一談。RSS 與 Chrome 工作管理員的記憶體指標也不能直接相加或當成同一數據。

原生橋接每次只讀取一筆至多 4096 bytes 的額度資料、回覆後退出，沒有常駐 Native Messaging port。DOM 讀取只重試 24 次、每次間隔 300ms，沒有 MutationObserver 或歷史快照陣列。未發現這些元件會有意累積大量內容，但這不是 heap profile 證據。

## 1.1.0 的修正

- 啟用時開啟靜態「同步中」分頁，讓原用量頁變成 inactive；這個分頁沒有 JavaScript、計時器或遠端資源。
- 每分鐘喚醒同一個用量頁，讀取後呼叫 `tabs.discard(tabId)` 卸載背景頁內容；成功與失敗都清理。不建立新的用量頁，也不累積頁面。
- 同時只允許一筆 DOM 讀取，忽略重複完成通知。卸載通知不會觸發遞迴讀取。
- Session storage 只保存單筆同步狀態，service worker 休眠後仍能接續；載入超過 45 秒後，下一次 alarm 可以重新嘗試。DOM 讀取、Native Messaging 與 reload 各有 15 秒逾時，完成後清掉計時器。
- 使用者正在看的用量頁不卸載，切到其他頁後再釋放。離開用量頁或關閉同步分頁即取消 alarm；停止後不接受尚未送往橋接的舊讀取結果。
- 保持原有 extension ID 與權限，沒有新增所有網站讀取、Cookie、debugger 或 tabs 權限。

API 行為參考：[Chrome tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-discard)、[activeTab 權限](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)。`discard` 會卸載內容但保留頁籤；不能卸載 active 頁籤。同一來源的重新載入會延續 activeTab 授權。

## 驗證與限制

執行：

```sh
TZ=Asia/Taipei node --test tests/test_claude_sync.mjs tests/test_claude_web.mjs
.venv/bin/python -m unittest discover -s tests
```

新增測試涵蓋 1000 次模擬同步及 worker 重建、分頁數與狀態大小不成長、每輪卸載、重複通知、原生橋接失敗、DOM 與橋接逾時復原、保護正在看的分頁、離開用量頁、關閉同步頁、同步中停止、載入卡住後恢復。模擬循環不能證明真實 Chrome 的長時間記憶體曲線。

實機驗證方式：

1. 在 Chrome 擴充功能管理頁重新載入 1.1.0，再於 Claude 用量頁啟動；確認多出「同步中」分頁並顯示 ON。
2. 保持選取「同步中」分頁，用 Chrome 工作管理員分別找「SmartScreen Claude 用量同步」與 Claude 用量頁，記錄每分鐘喚醒前後的記憶體。不要把其他 Claude 聊天或官方 Claude 擴充功能歸入同步器。
3. 確認連續至少三輪本機快取的 fetched_at 更新、面板數字與官方頁面相符，且閒置期間用量頁內容被卸載。之後觀察 30–60 分鐘，並於數小時後比較是否繼續單調增加。
4. 手動選取用量頁，確認不被卸載；切回同步頁後確認釋放。關閉同步頁應停止更新。

本次瀏覽器自動化的安全政策阻擋擴充功能管理頁，因此需要使用者手動重新載入。尚未完成新版實際 Chrome 同步、activeTab 在 discard/reload 後的授權延續與長時間 RAM 量測；未宣稱已證明 2 GB 問題消失。喚醒期間仍有整個 Claude SPA 的短暫記憶體開銷，也無法限制網站、Chrome 共用程序或其他擴充功能的記憶體。
