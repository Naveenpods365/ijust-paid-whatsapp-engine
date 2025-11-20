const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const XLSX = require("xlsx");
const puppeteer = require("puppeteer");
const QRCode = require("qrcode");
const fs = require("fs");

const GROUP_NAME = "Deals & Discounts Corner"; // change this
const TARGET_GROUP_NAME = "Ijustpaid Deal Corner";
const AMAZON_ASSOC_TAG = "ijustpaiddeal-20";
const SOURCE_GROUP_NAMES = ["Deals & Discounts Corner", "Deals -1", "Deal -2"];

let sourceGroupIds = new Set();
let targetGroupChatId = "";

// Excel file setup
const FILE_NAME = "deals.xlsx";
let dataRows = [];

try {
    const workbook = XLSX.readFile(FILE_NAME);
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    dataRows = XLSX.utils.sheet_to_json(sheet);
} catch (e) {}

const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        headless: false,
        executablePath: puppeteer.executablePath(),
        ignoreHTTPSErrors: true,
        args: ["--ignore-certificate-errors"],
    },
});

client.on("qr", (qr) => {
    console.log(
        "QR received. Showing in terminal. If not visible, enlarge your terminal window."
    );
    qrcode.generate(qr, { small: true });
    QRCode.toFile("whatsapp-qr.png", qr, { width: 600 })
        .then(() =>
            console.log(
                "Saved QR to whatsapp-qr.png. Open this image and scan it in WhatsApp > Linked devices."
            )
        )
        .catch(() => console.log("Could not save QR image file."));
});

client.on("loading_screen", (percent, message) => {
    console.log("Loading:", percent, message);
});

client.on("change_state", (state) => {
    console.log("State:", state);
});

client.on("auth_failure", (msg) => {
    console.error("Auth failure:", msg);
});

client.on("disconnected", (reason) => {
    console.log("Disconnected:", reason);
});

client.on("ready", async () => {
    console.log("Bot ready.");

    const chats = await client.getChats();
    const normalizeName = (s) => (s || "").trim().toLowerCase();
    const desiredSources = new Set(
        SOURCE_GROUP_NAMES.map((n) => normalizeName(n))
    );
    const sourceChats = chats.filter(
        (c) => c.isGroup && desiredSources.has(normalizeName(c.name))
    );
    const forwardChat = chats.find(
        (c) =>
            c.isGroup &&
            normalizeName(c.name) === normalizeName(TARGET_GROUP_NAME)
    );

    if (sourceChats.length === 0) {
        console.log("❌ Source groups not found. Check the names.");
        return;
    }

    if (!forwardChat) {
        console.log("❌ Target group not found. Check the name.");
        return;
    }

    sourceGroupIds = new Set(sourceChats.map((c) => c.id._serialized));
    console.log(
        "Source groups found:",
        sourceChats.map((c) => c.name).join(", ")
    );
    const matchedNames = new Set(sourceChats.map((c) => normalizeName(c.name)));
    const unmatched = SOURCE_GROUP_NAMES.filter(
        (n) => !matchedNames.has(normalizeName(n))
    );
    if (unmatched.length > 0) {
        console.log("Not found (check spelling/case):", unmatched.join(", "));
    }
    sourceChats.forEach((c) =>
        console.log("Source chat:", c.name, c.id._serialized)
    );
    targetGroupChatId = forwardChat.id._serialized;
    console.log("Target group found:", TARGET_GROUP_NAME);

    for (const sc of sourceChats) {
        const messages = await sc.fetchMessages({ limit: 4 });

        // console.log(Checking last ${messages.length} messages...);

        for (const m of messages) {
            if (m.body) {
                const body = m.body;
                const bodyToSend = AMAZON_ASSOC_TAG
                    ? rewriteAmazonLinks(body, AMAZON_ASSOC_TAG)
                    : body;
                client.sendMessage(targetGroupChatId, bodyToSend);
            }
        }
    }

    console.log("Now listening for new deals...");
});

client.on("message_create", async (msg) => {
    if (sourceGroupIds.size === 0) return;
    const chat = await msg.getChat().catch(() => null);
    if (!chat || !chat.isGroup) return;
    const chatId = chat.id._serialized;
    const chatName = chat.name || "unknown";
    if (!sourceGroupIds.has(chatId)) {
        console.log("Ignored message from:", chatName, chatId);
        return;
    }
    console.log("Forwarding message from:", chatName, chatId);
    processMessage(msg);
});

// Deal detection + Excel save
function processMessage(msg) {
    const text = msg.body;

    const isDeal =
        text.includes("http") ||
        text.toLowerCase().includes("amazon") ||
        text.toLowerCase().includes("flipkart") ||
        text.includes("₹") ||
        text.includes("% off");

    const forwardedText = AMAZON_ASSOC_TAG
        ? rewriteAmazonLinks(text, AMAZON_ASSOC_TAG)
        : text;

    if (targetGroupChatId) {
        client.sendMessage(targetGroupChatId, forwardedText);
    }

    if (isDeal) {
        console.log("DEAL FOUND:", text);

        dataRows.push({
            timestamp: msg.timestamp
                ? new Date(msg.timestamp * 1000).toISOString()
                : new Date().toISOString(),
            message: forwardedText,
        });

        saveToExcel();
    }
}

function rewriteAmazonLinks(text, tag) {
    const urlRegex = /(https?:\/\/\S+)/g;
    return text.replace(urlRegex, (match) => {
        try {
            const url = new URL(match);
            const host = url.hostname.toLowerCase();
            if (host.includes("amazon.")) {
                url.searchParams.set("tag", tag);
                const cleaned = new URL(url.toString());
                cleaned.searchParams.delete("ref");
                cleaned.searchParams.delete("psc");
                return cleaned.toString();
            }
            return match;
        } catch (e) {
            return match;
        }
    });
}

function saveToExcel() {
    const sheet = XLSX.utils.json_to_sheet(dataRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Deals");
    XLSX.writeFile(wb, FILE_NAME);
}

console.log("Starting WhatsApp client...");
client.initialize();
