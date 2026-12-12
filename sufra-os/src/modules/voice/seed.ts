/**
 * Demo rows for Voice & Conversations (generic, fictional Egyptian data). Local demo only — the conversation tables are
 * not part of supabase/seed.sql. Adds WhatsApp conversations that show the unified inbox (order, booking, complaint,
 * supplier, English), internal notes, branch + tags + sentiment on every conversation, manager voice notes and
 * voice-waiter sessions for the analytics.
 */
import { seedId } from "@/lib/id";
import type { Conversation, Message } from "@/data/types";
import type { SeedData } from "@/data/seed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "@/data/seedIds";
import { autoTagsFor, mergeTags } from "./lib/waInbox";
import { conversationSentiment } from "./lib/analytics";

const id = (k: string) => seedId(`sufra-zamalek:${k}`);

export function addVoiceDemo(data: SeedData, now: Date) {
  const R = DEMO_RESTAURANT_ID;
  const B = DEMO_BRANCH_ID;
  if (!data.restaurants.some((r) => r.id === R)) return;
  const T = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  type M = [minutesAgo: number, dir: "in" | "out", body: string, who?: string | null];

  const convo = (k: string, name: string, phone: string, msgs: M[], extra: Partial<Conversation> = {}) => {
    const cid = id(`wa:conv:${k}`);
    const rows: Message[] = msgs.map(([ago, dir, body, who], i) => ({
      id: id(`wa:msg:${k}:${i}`), restaurantId: R, createdAt: T(ago), updatedAt: T(ago), conversationId: cid, direction: dir,
      channel: dir === "in" ? "whatsapp" : "click_to_chat", kind: "text", template: null, lang: /[a-z]/i.test(body) && !/[؀-ۿ]/.test(body) ? "en" : "ar",
      category: dir === "out" ? "service" : null, body, params: {}, media: null, status: dir === "in" ? "received" : "opened",
      providerId: dir === "in" ? `wamid.demo.${k}.${i}` : null, error: null, sentBy: dir === "out" ? (who === undefined ? staffId("cashier1") : who) : null,
      sendAt: null, sentAt: dir === "out" ? T(ago) : null, deliveredAt: null, readAt: null, orderId: null, dedupeKey: null, costMicros: 0,
    }));
    data.messages.push(...rows);
    const last = rows[rows.length - 1];
    const inbound = rows.filter((m) => m.direction === "in");
    const trailingIn = rows.length - 1 - [...rows].reverse().findIndex((m) => m.direction === "out");
    data.conversations.push({
      id: cid, restaurantId: R, createdAt: rows[0].createdAt, updatedAt: last.createdAt, phone, name, customerId: null, status: "open",
      assignedTo: null, unread: rows.every((m) => m.direction === "in") ? rows.length : Math.max(0, rows.length - trailingIn), lastMessageAt: last.createdAt,
      lastInboundAt: inbound.length ? inbound[inbound.length - 1].createdAt : null, lastPreview: last.body.slice(0, 120), lastAutoReplyAt: null, tags: [], ...extra,
    });
  };

  convo("wa-order", "هبة الدسوقي", "+201005551301", [
    [7, "in", "مساء الخير، عايزة ٢ كشري كبير وواحد ملوخية بالفراخ توصيل"],
    [6, "in", "العنوان: شارع ٢٦ يوليو، الزمالك، عمارة ١٤ الدور التالت"],
  ]);
  convo("wa-book", "محمد الفقي", "+201005551302", [[3, "in", "ممكن احجز ترابيزة لـ ٦ النهارده الساعة ٩ بالليل؟"]], { branchId: B });
  convo("wa-complaint", "نهى سليمان", "+201005551303", [
    [55, "in", "الطلب وصل بارد ومتأخر ساعة إلا ربع 😡"],
    [50, "out", "متأسفين جدًا يا نهى، بنراجع مع المطبخ حالًا وهنعوضك."],
    [12, "in", "لسه مستنية حد يكلمني!!"],
  ], { assignedTo: staffId("manager"), priority: "high", branchId: B });
  convo("wa-thanks", "خالد منصور", "+201005551304", [
    [26 * 60, "in", "الكفتة كانت تحفة والتوصيل سريع، تسلم إيديكم 👌"],
    [26 * 60 - 3, "out", "تسلم يا خالد، منورنا دايمًا 💚"],
  ], { status: "closed", resolvedAt: T(26 * 60 - 3), branchId: B });
  convo("wa-en", "Sarah Mitchell", "+447700900123", [[18, "in", "Hi! Do you have vegan options? And how much is the koshary?"]]);
  convo("wa-supplier", "مورد الخضار — الحاج سيد", "+201005551305", [
    [4 * 60, "out", "السلام عليكم حاج سيد، أمر توريد PO-118: ٢٠ كيلو طماطم و١٠ كيلو بصل، مطلوب بكرة الصبح.", staffId("manager")],
    [4 * 60 - 20, "in", "تمام يا فندم، هيوصل الساعة ٨ الصبح إن شاء الله"],
  ], { tags: ["supplier"], branchId: B, status: "closed", resolvedAt: T(4 * 60 - 20) });

  // every conversation: branch, auto tags and mood (for the board and the analytics)
  for (const c of data.conversations) {
    if (c.restaurantId !== R) continue;
    const inbound = data.messages.filter((m) => m.conversationId === c.id && m.direction === "in").map((m) => m.body);
    c.tags = mergeTags(c.tags, inbound.flatMap(autoTagsFor));
    if (c.branchId === undefined) c.branchId = /\+9665/.test(c.phone) ? null : B;
    c.sentiment = conversationSentiment(inbound);
    const firstOut = data.messages.filter((m) => m.conversationId === c.id && m.direction === "out" && m.sentBy).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    c.firstResponseAt = firstOut?.createdAt ?? null;
    c.priority ??= c.sentiment === "negative" ? "high" : "normal";
  }

  const created = T(30);
  data.conversationNotes = [
    { id: id("wa:note:1"), restaurantId: R, createdAt: T(48), updatedAt: T(48), conversationId: id("wa:conv:wa-complaint"), body: "اتصلت بيها، هنبعت حلو مجاني مع الطلب الجاي — @تامر وافق", authorId: staffId("cashier1"), mentions: [staffId("manager")], pinned: true },
    { id: id("wa:note:2"), restaurantId: R, createdAt: created, updatedAt: created, conversationId: id("wa:conv:wa-order"), body: "زبونة جديدة، اسألها عن عضوية النقط", authorId: staffId("cashier2"), mentions: [], pinned: false },
  ];

  data.voiceNotes = [
    { id: id("voice:note:1"), restaurantId: R, createdAt: T(90), updatedAt: T(90), branchId: B, taskId: null, taskTitle: "تنظيف التلاجة الكبيرة", transcript: "يا جماعة التلاجة الكبيرة محتاجة تتنضف قبل استلام الخضار بكرة الصبح، ومتنسوش تكتبوا الحرارة.", durationSec: 9, audioPath: null, authorId: staffId("manager"), lang: "ar", status: "open", doneBy: null, doneAt: null },
    { id: id("voice:note:2"), restaurantId: R, createdAt: T(300), updatedAt: T(200), branchId: B, taskId: null, taskTitle: "ترتيب التراس", transcript: "التراس يترتب الساعة ستة، الحجز الكبير بتاع الساعة تسعة محتاج ترابيزتين جنب بعض.", durationSec: 8, audioPath: null, authorId: staffId("owner"), lang: "ar", status: "done", doneBy: staffId("waiter1"), doneAt: T(200) },
  ];

  const sess = (k: string, ago: number, surface: "guest" | "waiter" | "kitchen", mode: "push_to_talk" | "hands_free", turns: number, intents: Record<string, number>, orders: number, sec: number) => ({
    id: id(`voice:sess:${k}`), restaurantId: R, createdAt: T(ago), updatedAt: T(ago), branchId: B, surface, mode, turns, intents, ordersPlaced: orders, durationSec: sec, transcript: null, audioStored: false,
  });
  data.voiceSessions = [
    sess("1", 40, "guest", "push_to_talk", 6, { add_item: 2, ask_price: 2, yes: 1, ask_allergens: 1 }, 1, 140),
    sess("2", 95, "guest", "hands_free", 9, { add_item: 3, question: 2, yes: 2, request_bill: 1, read_order: 1 }, 1, 260),
    sess("3", 130, "waiter", "push_to_talk", 4, { add_item: 4 }, 3, 75),
    sess("4", 300, "guest", "push_to_talk", 3, { ask_ingredients: 2, call_waiter: 1 }, 0, 55),
    sess("5", 24 * 60, "kitchen", "hands_free", 5, { late: 4, rush: 1 }, 0, 3600),
  ];
}
