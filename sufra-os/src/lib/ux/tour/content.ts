/**
 * The tours, by role. Steps point at shell elements marked with `data-tour` (sidebar items are `[data-tour="nav:/path"]`),
 * so a tour keeps working whatever a screen does inside. Copy in Egyptian Arabic first, English second.
 */
import type { Tour } from "./model";

const nav = (path: string) => `[data-tour="nav:${path}"]`;

const basics: Tour["steps"] = [
  {
    id: "menu",
    title: { ar: "القائمة", en: "The menu" },
    body: { ar: "كل شاشات شغلك هنا، مرتّبة حسب الشغل. النقطة الدهبي جنب أي عنصر معناها فيه حاجة جديدة.", en: "Every screen you work with lives here. A gold dot next to an item means something new." },
    target: '[data-tour="sidebar"]',
    mobileTarget: '[data-tour="menu-button"]',
  },
  {
    id: "search",
    title: { ar: "دوّر على أي حاجة", en: "Find anything" },
    body: { ar: "طلب، صنف، زبون، ترابيزة، موظف أو مورد — اكتب أول حروفه. ⌘K أو / من الكيبورد.", en: "An order, item, customer, table, staff member or supplier — type a few letters. ⌘K or / on the keyboard." },
    target: '[data-tour="search"]',
    mobileTarget: '[data-tour="search-mobile"]',
  },
  {
    id: "create",
    title: { ar: "اعمل جديد بسرعة", en: "Create fast" },
    body: { ar: "زرار + بيفتح: طلب جديد، حجز، مصروف، طلب توريد… حسب صلاحياتك.", en: "The + button opens: new order, booking, expense, stock request… as your role allows." },
    target: '[data-tour="create"]',
    mobileTarget: '[data-tour="create-fab"]',
  },
  {
    id: "context",
    title: { ar: "كليك يمين أو ضغطة طويلة", en: "Right-click or long-press" },
    body: { ar: "على أي حتة في الشاشة: أوامر سريعة للشاشة اللي إنت فيها.", en: "Anywhere on a screen: quick actions for the screen you are on." },
  },
];

export const TOURS: Tour[] = [
  {
    id: "welcome-manager",
    title: { ar: "جولة سريعة في سُفرة", en: "A quick tour of Sufra" },
    roles: ["owner", "admin", "manager"],
    steps: [
      ...basics,
      { id: "summary", title: { ar: "الملخص", en: "Summary" }, body: { ar: "مبيعات النهارده، المخزون، والطلبات اللي مستنياك — في صفحة واحدة.", en: "Today's sales, stock and the requests waiting for you — on one page." }, target: nav("/summary"), path: "/summary" },
      { id: "stores", title: { ar: "المخازن", en: "Stores" }, body: { ar: "الخامات، الحركات، الجرد وطلبات التوريد.", en: "Raw materials, moves, counts and supply requests." }, target: nav("/stores"), path: "/stores" },
      { id: "finance", title: { ar: "الحسابات", en: "Finance" }, body: { ar: "القيود والخزنة والمشتريات والتقارير.", en: "Journal, treasury, purchases and reports." }, target: nav("/finance"), path: "/finance" },
    ],
  },
  {
    id: "welcome-cashier",
    title: { ar: "الكاشير في دقيقة", en: "The cashier in a minute" },
    roles: ["cashier"],
    steps: [
      { id: "pos", title: { ar: "الكاشير", en: "Cashier" }, body: { ar: "من هنا تفتح طلب، تختار الأصناف وتدفع. الإجمالي بيتحدّث قدامك.", en: "Open an order, pick items and take payment here. The total updates as you go." }, target: nav("/pos"), mobileTarget: '[data-tour="menu-button"]', path: "/pos" },
      { id: "orders", title: { ar: "الطلبات", en: "Orders" }, body: { ar: "كل طلبات اليوم، إعادة الطباعة والمرتجعات.", en: "Today's orders, reprints and refunds." }, target: nav("/orders"), path: "/orders" },
      basics[1],
      basics[3],
    ],
  },
  {
    id: "welcome-waiter",
    title: { ar: "شاشة الجرسون", en: "The waiter screen" },
    roles: ["waiter"],
    steps: [
      { id: "waiter", title: { ar: "ترابيزاتك", en: "Your tables" }, body: { ar: "الترابيزات، النداءات، والأكل الجاهز للتقديم.", en: "Tables, guest calls and food ready to serve." }, target: nav("/waiter"), mobileTarget: '[data-tour="menu-button"]', path: "/waiter" },
      basics[2],
      basics[3],
    ],
  },
  {
    id: "welcome-accountant",
    title: { ar: "الحسابات بسرعة", en: "Finance at a glance" },
    roles: ["accountant"],
    steps: [
      { id: "finance", title: { ar: "الحسابات", en: "Finance" }, body: { ar: "القيود، الخزنة، المبيعات والمشتريات — والفلاتر بتفتكر آخر اختيار.", en: "Journal, treasury, sales and purchases — filters remember your last choice." }, target: nav("/finance"), path: "/finance" },
      basics[1],
      basics[3],
    ],
  },
];
