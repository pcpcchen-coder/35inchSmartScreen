# 訂閱日期自動同步（1.2.0）

日期來源為使用者已登入 Chrome 的官方設定頁：ChatGPT `/settings/billing` 與 Claude `/settings/billing`（也支援 Claude 的 `#settings/billing` 路由）。只採用頁面明確寫出的續訂、取消／結束日期，不從過去付款、卡片有效期或額度重設日推算。

## 執行方式

使用者在擴充功能設定頁啟用並同意兩個來源的選用網站權限後，立即同步一次。Chrome alarm 每 360 分鐘再執行；開關在 local storage 中保留，Chrome 重啟時補回遺失的 alarm。

讀取兩家時依序開啟不搶焦點的臨時分頁，等待 SPA 載入後讀取 DOM。ChatGPT 只看 main 的段落；Claude 只看 status、設定對話框段落及有限大小的方案標題附近文字。只傳送 `{type, provider, event, date}` 給本機 Native Messaging host。程式沒有 fetch 私有帳單端點，不讀取 Cookie、token、付款方式、發票或聊天內容。

單一執行鎖防止重疊；DOM 載入重試與原生橋接各有 15 秒上限。結束後清理臨時分頁，2 分鐘的清理 alarm 處理 worker 被中止後的殘留。登出導向頁也清理；使用者曾選取的分頁則保留。Chrome 沒有正常視窗時不主動開新視窗。

本機各 provider 以獨立原子檔案保存，避免日期更新覆蓋亮度等偏好。面板與選單列讀取自動日期時優先於歷史手動值；自動日期在選單列只讀。失敗保留上次日期並顯示 STALE；24 小時未成功更新也標示 STALE。失敗不會以今天、下一個月或帳單日自動補值。

## 部署與檢查

先更新本機橋接、選單列工具與面板服務，再由使用者重新載入 Chrome 擴充功能並啟用日期同步。新增 ChatGPT 網站授權必須由使用者在 Chrome 提示中同意。

```sh
.venv/bin/python install_claude_bridge.py install
.venv/bin/python install_menu.py install
.venv/bin/python service.py install
.venv/bin/python -m unittest discover -s tests
TZ=Asia/Taipei node --test tests/*.mjs
```

本次已驗證兩家真實帳單頁都有明確的日期句子，並透過同一解析器與已安裝的 Native Messaging host 匯入初始快照，回讀面板／選單列的資料模型確認日期與事件。這個初始匯入不等於擴充功能定期工作已啟用。

測試通過 18 項 Python、36 項 JavaScript，涵蓋原有用量更新、日期格式、無效及衝突日期、忽略卡片／發票日期、兩家分開處理、分頁清理、登入失敗、不搶焦點、停止期間取消匯入、worker 清理、權限拒絕、同時觸發、快取隱私與偏好保留。

## Chrome 實測（2026-12-17）

1.2.0 啟用後，兩家的成功時間與本機接收時間相符。再按「立即更新訂閱日期」，兩筆時間均前進，事件類型與日期一致，選單列讀取結果均未過期。檢查結束後沒有殘留兩家的臨時帳單頁。這次驗證涵蓋啟用及按鈕觸發，未等候完整 6 小時排程，也未量測長時間記憶體變化。

同時發現 Claude 用量頁的每週重設時間可能改用中文月日。1.2.0 仍能每分鐘同步百分比，但遇到這種格式時會回報 RESET UNKNOWN。1.2.1 補上解析，使用實際網頁格式在隔離快取重播，面板狀態為 LIVE／O。這項測試與已載入新版的 Chrome 背景同步分開驗證。
