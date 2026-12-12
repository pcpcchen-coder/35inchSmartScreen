import {createSync} from "./sync.mjs";
import {createBillingSync} from "./billing-sync.mjs";
import {isBillingPage} from "./subscription-page.mjs";

const sync = createSync(chrome);
const billing = createBillingSync(chrome);
chrome.action.onClicked.addListener(tab => {
    if (isBillingPage("chatgpt", tab.url) || isBillingPage("claude", tab.url)) {
        chrome.runtime.openOptionsPage();
    } else sync.toggle(tab);
});
chrome.alarms.onAlarm.addListener(alarm => sync.alarm(alarm));
chrome.alarms.onAlarm.addListener(alarm => billing.alarm(alarm).catch(() => {}));
chrome.tabs.onUpdated.addListener((tabId, change) => sync.updated(tabId, change));
chrome.tabs.onRemoved.addListener(tabId => sync.removed(tabId));
chrome.tabs.onActivated.addListener(info => sync.activated(info));
chrome.tabs.onActivated.addListener(info => billing.activated(info).catch(() => {}));
chrome.tabs.onReplaced.addListener((addedId, removedId) => sync.replaced(addedId, removedId));
chrome.tabs.onReplaced.addListener((addedId, removedId) => billing.replaced(addedId, removedId).catch(() => {}));
chrome.runtime.onStartup.addListener(() => billing.restore().catch(() => {}));
chrome.runtime.onInstalled.addListener(() => billing.restore().catch(() => {}));
chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("syncing.html") ||
        message?.type !== "billing" || !["enable", "disable", "refresh"].includes(message.action)) return;
    const operation = message.action === "refresh" ? billing.run() : billing[message.action]();
    operation.then(() => reply({ok: true}), error => reply({ok: false, error: error.message}));
    return true;
});
