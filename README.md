# TURZX 3.5 吋用量面板

用 Mac 把 ChatGPT 的 Work／Codex 用量送到 TURZX 3.5 吋 USB 小螢幕，也能接上 Claude Code 額度。畫面使用直向 320 × 480 解析度。

![ChatGPT 與 Claude 同頁示意圖，使用範例數字](docs/combined-preview.png)

## 畫面顯示

預設在同一畫面顯示 ChatGPT 和 Claude。兩家的區塊各自顯示剩餘額度、資料時間和從官方帳單頁同步的訂閱日期。

- **剩餘額度**依帳號實際回傳的週期顯示，例如 5 小時與每週剩餘百分比，以及距離重設的時間。
- **名稱後的 O／X**顯示用量更新是否正常。資料缺失、同步延遲或重設後還沒有新資料時會顯示 X。
- **最後更新時間**以 Mac 的本地時間顯示。ChatGPT 預設每 30 秒查詢一次，Claude 的時間代表最後匯入或接收的時間。重設倒數在本機更新。
- **LIVE** 表示 ChatGPT 額度已同步。**STALE** 表示使用上次取得的資料，**OFFLINE** 表示尚未取得額度。Claude 從桌面 App 匯入時顯示 **SNAPSHOT**。

ChatGPT 額度來自 Work／Codex 共用用量。一般 Chat 的模型訊息上限和 OpenAI API 帳單有各自的用量來源。程式使用 Codex 既有的 ChatGPT 登入，只查詢用量，不會發送模型請求，也不會把用量存進檔案或 GitHub。

## 安裝與試跑

需要 macOS、Python 3.11 以上、libusb、支援用量查詢的 Codex CLI，以及已透過 ChatGPT 帳號登入的 Codex。程式會先找 PATH 上的 `codex`，再找 `/Applications/ChatGPT.app` 內建的 CLI。

1. 把 TURZX 3.5 吋螢幕接到 Mac 的 USB 資料埠。已實測的裝置是 Turing `UsbMonitor`、VID/PID `1a86:5722`、序號 `USB35INCHIPSV2`。
2. 下載程式並建立 Python 環境。

   ```sh
   brew install libusb
   git clone https://github.com/pcpcchen-coder/35inchSmartScreen.git
   cd 35inchSmartScreen
   python3 -m venv .venv
   .venv/bin/python -m pip install -r requirements.txt
   ```

3. 查詢一次並送到螢幕。確認硬體畫面後，移除 `--once` 就會持續刷新。

   ```sh
   .venv/bin/python dashboard.py --once
   .venv/bin/python dashboard.py
   ```

可以用 `--interval 60` 調整查詢間隔，或以 `--port /dev/cu.usbmodem…` 依 USB 位置指定裝置。畫面透過 USB bulk 直接傳輸。拔掉螢幕後，背景程式會在 USB 裝置重新出現時重連。

只想預覽版面時，用以下指令產生範例 PNG。這個模式不會查詢帳號或使用 USB。

```sh
.venv/bin/python dashboard.py --preview-combined preview.png
```

## 登入後自動啟動

結束前景測試後，執行下列指令。服務會立即啟動，之後在同一位 macOS 使用者登入時自動啟動。

```sh
.venv/bin/python service.py install
.venv/bin/python service.py status
tail -n 30 ~/Library/Logs/35inchSmartScreen/dashboard.log
```

要停止服務並取消自動啟動，執行 `.venv/bin/python service.py uninstall`。程式資料夾移動後，請從新位置重新執行安裝。

## 從 macOS 選單列開關面板

在已建好 Python 環境的專案目錄執行下列指令。建置選單列工具需要 Xcode 或其命令列工具。

```sh
.venv/bin/python install_menu.py install
```

安裝後點選右上角的 **SmartScreen 小螢幕圖示**。工具會在登入時開啟，即使面板目前停止，仍可從圖示重新啟動。

- **啟動面板**會立刻開始並設定登入自動啟動。**停止面板**會結束更新並取消面板的登入自動啟動。
- **立即同步 ChatGPT**會要求背景服務重新查詢。Claude 可使用 Chrome 同步、桌面快照或 Claude Code 狀態列。
- **訂閱日期**顯示 ChatGPT／Claude 的續訂或結束日；自動同步啟用後不必手動輸入。選單列中的自動日期會標示「自動」，並以官方頁同步結果為準。
- **顯示內容**可選同頁顯示、只顯示 ChatGPT 或只顯示 Claude。尚未接到用量時，對應區塊會顯示等待畫面。
- **同步間隔與螢幕亮度**可直接調整。勾選 **停止面板時熄屏** 可在正常停止時關閉小螢幕。
- **結束選單列工具**可暫時收起圖示。要再開啟，可從 Finder 開啟 `~/Applications/SmartScreen.app`。

要解除選單列工具的安裝，執行 `.venv/bin/python install_menu.py uninstall`。面板本身請用 `service.py` 管理。

## 加上 Claude 用量

![Claude 面板示意圖，使用範例數字](docs/claude-preview.png)

Claude 區塊顯示 5 小時與每週額度。匯入或接收到新資料後，會直接更新同一畫面。

### 用 Chrome 每分鐘自動同步

開啟 [Claude 用量頁](https://claude.ai/settings/usage)，沿用 Chrome 中的登入。選用的 SmartScreen 擴充功能會每分鐘喚醒指定的頁籤，把頁面上顯示的訂閱用量百分比和重設時間送到本機，隨即卸載背景用量頁以釋放記憶體。Chrome 關閉、頁籤關閉或離開用量頁後，須重新啟用。最近同步資料顯示 **LIVE**，超過 3 分鐘未收到資料顯示 **STALE**。

1. 在專案目錄執行 `.venv/bin/python install_claude_bridge.py install`，註冊只接受本擴充功能的本機橋接程式。
2. 在 Chrome 的 `chrome://extensions` 啟用開發人員模式，選「載入未封裝項目」，並選取專案裡的 `chrome-claude` 資料夾。名稱為「SmartScreen AI 用量與訂閱同步」，沿用舊版相同的 extension ID。
3. 在登入後的 Claude 用量頁點擴充功能圖示。首次啟動需在 Chrome 提示中允許 **僅限 `claude.ai`** 的網站存取權，以便頁面休眠、頁籤物件被替換後仍可繼續同步。拒絕時不會啟動同步。新版會自動開啟很輕的「SmartScreen · Claude 同步中」分頁，原用量頁留在背景。出現 **ON** 就已同步；從「同步中」分頁再點一次圖示可停止。
4. 請保留這兩個分頁，可把視窗縮到最小。用其他頁籤聊天。關閉任一同步分頁或離開用量頁會停止同步。若要恢復，回到用量頁重新點圖示。

**從 1.2.0 更新到 1.2.1** 只需在 `chrome://extensions` 重新載入 SmartScreen，再到 Claude 用量頁點一次圖示，保留新開的「同步中」分頁。訂閱日期同步開關會保留，不新增權限。若從 1.1.x 升級，請先執行 `.venv/bin/python install_claude_bridge.py install`、`.venv/bin/python install_menu.py install` 與 `.venv/bin/python service.py install`。

1.2.1 可讀取 Claude 以「月／日」顯示的中文重設時間（例如「12月24日 上午11:00 重設」）。若有百分比但仍顯示 X 和 RESET UNKNOWN，代表缺少可驗證的重設時間。請先確認擴充功能版本和官方用量頁的文字。

Chrome 不允許卸載目前選取的分頁，縮到最小也一樣。因此省記憶體模式需要保留「同步中」分頁。若手動選取 Claude 用量頁，程式會保留畫面；切到其他分頁後才卸載。喚醒時仍會短暫使用 Claude 網站所需的記憶體，這不是零記憶體模式。同步失敗也會嘗試卸載背景頁，單次讀取與橋接各有 15 秒逾時，下一分鐘重試。

記憶體檢查結果與驗證方式見 [Claude 同步記憶體調查](docs/claude-memory.md)。

橋接程式只保存額度、重設時間及選用的訂閱日期，不存 Cookie 或 API 金鑰。若顯示 **!**，請確認本機橋接已註冊、瀏覽器已登入。解除安裝時，在 Chrome 移除擴充功能，並執行 `.venv/bin/python install_claude_bridge.py uninstall`。

### 自動同步 ChatGPT／Claude 訂閱日期

在新版「同步中」分頁按 **啟用訂閱日期自動同步**，並由使用者同意 Chrome 的 `chatgpt.com` 與 `claude.ai` 選用網站授權。這項授權涵蓋各自網站；程式只針對指定帳單頁讀取續訂／結束日期。請保持這個 Chrome 設定檔已登入兩家帳號。

- 啟用後立即讀取兩家官方帳單頁，之後 **每 6 小時**更新。開關會保留，Chrome 重啟後自動恢復排程。
- 臨時帳單分頁依序開啟，讀取後立即關閉；若使用者選取過該頁，則保留給使用者。登出導向的臨時頁也會清理，不會每次累積一個分頁。
- 訂閱日期同步與每分鐘 Claude 用量同步分開。關閉「同步中」分頁可停止 Claude 用量同步，已啟用的訂閱日期排程仍會執行；要停止日期排程，按 **停止訂閱日期自動同步**。
- 日期成功同步後會覆蓋舊手動值供面板顯示；同步失敗會保留上次日期並標示 **STALE**。超過 24 小時沒有成功更新，也會標示 STALE。兩家獨立處理，一家失敗不會阻擋另一家。
- **立即更新訂閱日期**可要求提前檢查；之後不必手動改日期。也可從擴充功能的選項開啟這個控制頁。

Chrome 關閉時無法讀取帳單頁，或 Chrome 沒有一般視窗時會等下次排程再試。日期快取放在 `~/Library/Caches/35inchSmartScreen/subscriptions/`，每家只存一筆事件、日期、同步時間與失敗時間，權限為 0600；不保存發票、金額、卡號、帳單地址或帳號登入資料。詳見 [訂閱日期同步設計與驗證](docs/subscription-sync.md)。

### 使用 Claude 桌面 App

在 Claude App 打開 **設定 → 使用量**，再從 SmartScreen 選單列選 **匯入 Claude App 用量…**。填入畫面顯示的「已使用」百分比，重設時間可留白。若目前工作階段顯示「從您的第一則訊息開始」，填 0% 並留白重設時間即可。

小螢幕會把這筆資料標為 **SNAPSHOT** 並顯示匯入時間。下次要更新時，再從 Claude App 匯入最新數字。

### 隨 Claude Code 回覆更新

可使用 Claude Code 終端版的官方狀態列更新額度。請先安裝 Claude Code，並用 Claude 訂閱帳號登入。

1. 終端機進入這個 repo，執行以下指令產生 `statusLine` 設定內容。

   ```sh
   .venv/bin/python -c 'import json, shlex, sys; from pathlib import Path; print(json.dumps({"statusLine": {"type": "command", "command": shlex.join([sys.executable, str(Path("claude_usage.py").resolve())])}}, indent=2))'
   ```

2. 把產生的 `statusLine` 欄位合併到 `~/.claude/settings.json`。如果原本已有自訂狀態列，可在原本的腳本中把同一份 stdin JSON 也傳給產生的指令，並把這段指令的 stdout 導向 `/dev/null`，以保留原本的終端機輸出。
3. 開啟 Claude Code，等平常使用時收到第一個助理回覆。不必重啟小螢幕服務。

Claude 區塊會顯示最後收到資料的時間。Claude Code 狀態列資料超過 15 分鐘會標示 **CACHED**。額度週期已到期時會顯示 **UPDATE DUE**，等新的回覆提供額度。這條管道會在 Claude Code 下次回覆時更新。

介接腳本只把時間、用量百分比和重設時間寫到本機的 `~/Library/Caches/35inchSmartScreen/claude-usage.json`。移除狀態列設定並刪除該檔案，即可清除小螢幕上已快取的 Claude 用量。

```sh
.venv/bin/python dashboard.py --preview-claude claude-preview.png
```

## 小螢幕更新方式

TURZX 透過 USB 接收點陣圖，macOS 會把它辨識為 USB 裝置。面板平常只傳送有變化的小區塊，例如剩餘額度、倒數或最後同步時間。從選單列變更顯示內容時，較大的變動仍可能看見重繪。第一次開啟或重新連線時會送完整畫面。

## 畫面出現橫線或亂碼

從舊版升級時，更新 Python 相依套件，然後重新啟動背景服務。若仍有殘留亂碼，拔掉這台小螢幕的 USB 再插回，讓螢幕重新初始化。

```sh
brew install libusb
git pull --ff-only
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python service.py install
```

## 參考資料

- [ChatGPT 帳單設定](https://chatgpt.com/settings/billing)
- [Claude 帳單設定](https://claude.ai/settings/billing)
- [Codex App Server 用量與額度介面](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)
- [OpenAI Work／Codex 用量說明](https://help.openai.com/en/articles/20001516-managing-usage-with-gpt-6-astra-in-work-and-codex)
- [Turing Smart Screen 3.5 吋硬體識別](https://github.com/mathoudebine/turing-smart-screen-python/wiki/Hardware-revisions#turing-smart-screen-35)
- [TURZX Rev. A 序列埠協定參考](https://github.com/mathoudebine/turing-smart-screen-python/blob/main/library/lcd/lcd_comm_rev_a.py)
- [macOS 花屏與 USB bulk 傳輸驗證](https://github.com/mathoudebine/turing-smart-screen-python/issues/7)
- [Claude Code 狀態列的訂閱用量欄位](https://code.claude.com/docs/en/statusline#rate-limit-usage)
