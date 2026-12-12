import {createSync} from "./sync.mjs";

const sync = createSync(chrome);
chrome.action.onClicked.addListener(tab => sync.toggle(tab));
chrome.alarms.onAlarm.addListener(alarm => sync.alarm(alarm));
chrome.tabs.onUpdated.addListener((tabId, change) => sync.updated(tabId, change));
chrome.tabs.onRemoved.addListener(tabId => sync.removed(tabId));
chrome.tabs.onActivated.addListener(info => sync.activated(info));
chrome.tabs.onReplaced.addListener((addedId, removedId) => sync.replaced(addedId, removedId));
