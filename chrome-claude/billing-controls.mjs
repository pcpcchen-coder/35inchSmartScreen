import {BILLING_ORIGINS} from "./billing-sync.mjs";

const enable = document.getElementById("enable-billing");
const disable = document.getElementById("disable-billing");
const refresh = document.getElementById("refresh-billing");
const message = document.getElementById("billing-message");
const results = document.getElementById("billing-results");
let busy = false;

async function render() {
    const {sync} = await chrome.storage.session.get("sync");
    document.getElementById("usage-status").textContent = sync ? "Claude 用量同步中" : "SmartScreen 同步設定";
    const {billingEnabled = false, billingResults = {}} = await chrome.storage.local.get(["billingEnabled", "billingResults"]);
    enable.hidden = billingEnabled;
    disable.hidden = !billingEnabled;
    refresh.hidden = !billingEnabled;
    for (const button of [enable, disable, refresh]) button.disabled = busy;
    results.replaceChildren();
    for (const [provider, name] of [["chatgpt", "ChatGPT"], ["claude", "Claude"]]) {
        const result = billingResults[provider];
        const row = document.createElement("p");
        row.textContent = !result ? `${name}：尚未同步` : result.ok ?
            `${name}：${result.event === "ends" ? "結束" : "續訂"} ${result.date} · ${new Date(result.checkedAt).toLocaleString()}` :
            `${name}：${result.error} · 保留上次日期`;
        results.append(row);
    }
}

async function command(action) {
    busy = true;
    message.textContent = "正在讀取官方帳單頁…";
    await render();
    try {
        const response = await chrome.runtime.sendMessage({type: "billing", action});
        if (!response?.ok) throw Error(response?.error || "同步未完成");
        message.textContent = action === "disable" ? "已停止訂閱日期自動同步。" : "已完成檢查，結果如下。";
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; await render(); }
}

enable.addEventListener("click", async () => {
    // Call request directly from the click; no await before the permission prompt.
    const pending = chrome.permissions.request({origins: BILLING_ORIGINS});
    try {
        if (await pending) await command("enable");
        else message.textContent = "尚未授權，自動同步未啟用。";
    } catch (error) { message.textContent = error.message; }
});
disable.addEventListener("click", () => command("disable"));
refresh.addEventListener("click", () => command("refresh"));
chrome.storage.onChanged.addListener(() => { render(); });
render();
