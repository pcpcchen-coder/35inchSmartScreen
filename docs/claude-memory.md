# Claude 同步記憶體調查

檢查日期：2026-12-12，Asia/Taipei。修正版本：Chrome extension 1.1.1。

**最新狀態：** 使用者完成授權後，10:48–10:56 的多輪同步與記憶體實測通過。詳見 [1.1.1 實機驗證紀錄](claude-memory-validation-2026-12-12.md)。下文保留前兩輪調查與失敗紀錄，請依時間區分。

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
- 1.1.0 保持原有 extension ID 與權限；實機驗證後發現只靠 activeTab 無法跨越 WebContents 被銷毀的 discard，1.1.1 改為啟動時請求可選的 `https://claude.ai/*` 授權。未增加所有網站、Cookie、debugger 或 tabs 權限；只有使用者在 Chrome 同意後才會開始同步。程式仍只針對選定用量頁操作，但此網站授權本身涵蓋 claude.ai，不能縮成只有 DOM 的額度欄位。

API 行為參考：[Chrome tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-discard)、[activeTab 權限](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)。`discard` 會卸載內容但保留頁籤；不能卸載 active 頁籤。同一來源的一般重新載入會延續 activeTab 授權，但 discard 銷毀 WebContents 時該臨時授權會清除。

## 驗證與限制

執行：

```sh
TZ=Asia/Taipei node --test tests/test_claude_sync.mjs tests/test_claude_web.mjs
.venv/bin/python -m unittest discover -s tests
```

新增測試涵蓋 1000 次模擬同步及 worker 重建、分頁數與狀態大小不成長、每輪卸載、重複通知、原生橋接失敗、DOM 與橋接逾時復原、保護正在看的分頁、離開用量頁、關閉同步頁、同步中停止、載入卡住後恢復。模擬循環不能證明真實 Chrome 的長時間記憶體曲線。

實機驗證方式：

1. 在 Chrome 擴充功能管理頁重新載入 1.1.1，再於 Claude 用量頁啟動；確認多出「同步中」分頁並顯示 ON。
2. 保持選取「同步中」分頁，用 Chrome 工作管理員分別找「SmartScreen Claude 用量同步」與 Claude 用量頁，記錄每分鐘喚醒前後的記憶體。不要把其他 Claude 聊天或官方 Claude 擴充功能歸入同步器。
3. 確認連續至少三輪本機快取的 received_at 更新、面板數字與官方頁面相符，且閒置期間用量頁內容被卸載。之後觀察 30–60 分鐘，並於數小時後比較是否繼續單調增加。
4. 手動選取用量頁，確認不被卸載；切回同步頁後確認釋放。關閉同步頁應停止更新。

本次瀏覽器自動化的安全政策阻擋擴充功能管理頁，因此需要使用者手動重新載入。尚未完成新版實際 Chrome 同步、activeTab 在 discard/reload 後的授權延續與長時間 RAM 量測；未宣稱已證明 2 GB 問題消失。喚醒期間仍有整個 Claude SPA 的短暫記憶體開銷，也無法限制網站、Chrome 共用程序或其他擴充功能的記憶體。


## 10:25–10:30 實機回測與 1.1.1 修正

使用者重新載入 1.1.0 後，10:25:44 本機快取成功收到 5 小時 **52%**、每週 **44%**；面板服務於 10:25:47 記錄顯示 web 用量。其後連續觀察未再更新，Chrome 圖示標題顯示「同步失敗 · 請檢查 Claude 用量頁」。因此 1.1.0 的連續同步驗證失敗，不能將低記憶體視為完整成功。

Chrome 工作管理員實測「SmartScreen · Claude 同步中」約 **36.1 MB → 35.0 MB**（包含同一程序中的同步 worker；不要重複加總）。該觀察期間沒有接近 2 GB，但因同步卡住，這也不能代表正常連續同步時的長時間記憶體曲線。另有前一輪檢查保留的獨立 Claude 用量頁，工作管理員顯示約 460 MB；比對完畢已關閉該檢查頁，不動使用者的聊天頁。

重新整理官方用量頁直到「最後更新：剛剛」，仍為 **52% / 44%**，與快取最後一筆一致；數值正確，但時間戳未持續前進。

根據 Chromium 實作，discard 可建立新的 WebContents 並替換舊物件，tabs event router 會發出 onReplaced；ActiveTabPermissionGranter 在 WebContentsDestroyed 清除臨時授權。1.1.0 既沒有追蹤替換後的頁籤 ID，也只有臨時 activeTab 授權，因此無法可靠地反覆 discard/reload。

1.1.1 增加：

- 保存 `tabs.discard()` 回傳的新 ID，並監聽 `tabs.onReplaced`；兩種通知順序都能接續，舊文件的讀取結果會被作廢。
- 由使用者啟動時請求可選的單一來源 `https://claude.ai/*`，讓授權不依附被銷毀的 WebContents；拒絕則不啟動。
- 圖示標題附上實際的啟動／喚醒／讀取橋接錯誤原因，最多 160 字元，不保存錯誤歷史。
- 新增 1000 次頁籤 ID 替換與 worker 重建測試、onReplaced 早晚通知、授權拒絕、替換期間取消舊讀取等回歸測試；JavaScript 19 項通過。

實作依據：

- [Chromium tab lifecycle](https://github.com/chromium/chromium/blob/main/chrome/browser/resource_coordinator/tab_lifecycle_unit.cc)
- [Chromium tabs event router](https://github.com/chromium/chromium/blob/main/chrome/browser/extensions/api/tabs/tabs_event_router.cc)
- [Chromium temporary permission granter](https://github.com/chromium/chromium/blob/main/extensions/browser/permissions/active_tab_permission_granter.cc)

仍須使用者重新載入 1.1.1 並同意 Chrome 的 claude.ai 選用授權後，才能接續新版的多輪同步與記憶體實測。以上列出的觀察均為 1.1.0 實測，未假裝成 1.1.1 的驗證結果。
