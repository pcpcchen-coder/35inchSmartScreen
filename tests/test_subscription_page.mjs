import test from "node:test";
import assert from "node:assert/strict";
import {isBillingPage, parseSubscription, readSubscriptionLines} from "../chrome-claude/subscription-page.mjs";

test("only accepts the official provider billing location", () => {
    assert.ok(isBillingPage("chatgpt", "https://chatgpt.com/settings/billing"));
    assert.ok(isBillingPage("claude", "https://claude.ai/new#settings/billing"));
    for (const url of ["https://example.org/settings/billing", "https://claude.ai/chat/test", "invalid"]) {
        assert.equal(isBillingPage("claude", url), false);
    }
    assert.equal(isBillingPage("other", "https://chatgpt.com/settings/billing"), false);
});

test("recognizes explicit Chinese and English renewal/end dates", () => {
    for (const text of ["你的方案將於 2027年2月8日 自動續訂", "Your plan automatically renews on February 8, 2027",
        "Next payment on 8 Feb 2027", "下次付款：2027-02-08"]) {
        assert.deepEqual(parseSubscription([text]), {event: "renews", date: "2027-02-08"});
    }
    for (const text of ["您的訂閱將於 2027年2月5日 取消。", "Your subscription will be canceled on Feb 5, 2027",
        "Your plan ends on 2027/02/05"]) {
        assert.deepEqual(parseSubscription([text]), {event: "ends", date: "2027-02-05"});
    }
});

test("ignores invoice/card/reset dates, invalid dates and conflicting events", () => {
    assert.equal(parseSubscription(["有效期限 05/2028", "已付款 2027年2月8日", "Resets February 8, 2027",
        "Cancelled subscription invoice February 8, 2027"]), null);
    assert.equal(parseSubscription(["Your plan renews February 30, 2027"]), null);
    assert.equal(parseSubscription(["Your plan ends February 5, 2027 and renews February 5, 2027"]), null);
    assert.equal(parseSubscription(["Your plan ends February 5, 2027", "Your plan renews February 8, 2027"]), null);
    assert.deepEqual(parseSubscription(["Your plan renews February 8, 2027", "Your plan renews February 8, 2027"]),
        {event: "renews", date: "2027-02-08"});
});

test("reader scans only subscription DOM nodes and never dumps the document body", () => {
    const node = text => ({innerText:text, getBoundingClientRect:()=>({width:100})});
    globalThis.location = new URL("https://chatgpt.com/settings/billing");
    globalThis.document = {querySelectorAll: selector => {
        assert.equal(selector, "main p");
        return [node("你的方案將於 2027年2月8日 自動續訂"), node("Private invoice info")];
    }};
    try {
        assert.deepEqual(readSubscriptionLines("chatgpt"), ["你的方案將於 2027年2月8日 自動續訂"]);
        globalThis.location = new URL("https://chatgpt.com/chat/test");
        assert.deepEqual(readSubscriptionLines("chatgpt"), []);
    } finally {
        delete globalThis.location;
        delete globalThis.document;
    }
});
