/** Generic Egyptian demo menu for the voice tests (not imported by the app). */
import type { VoiceMenu } from "./menuMatch";

const L = (ar: string, en: string) => ({ ar, en });
export const MENU: VoiceMenu = {
  currency: "EGP",
  categories: [
    { id: "c-main", name: L("أطباق رئيسية", "Mains") },
    { id: "c-drinks", name: L("مشروبات", "Drinks") },
    { id: "c-dessert", name: L("حلويات", "Desserts") },
  ],
  items: [
    { id: "i-koshary", categoryId: "c-main", name: L("كشري", "Koshary"), description: L("عدس وأرز ومكرونة وصلصة ودقة", "Lentils, rice, pasta, tomato sauce"), price: 75, available: true, tags: [], groupIds: ["g-size", "g-extra"] },
    { id: "i-molokhia", categoryId: "c-main", name: L("ملوخية بالفراخ", "Molokhia with chicken"), description: L("ملوخية خضرا مع نص فرخة", "Jute leaves with half a chicken"), price: 160, available: true, tags: [], groupIds: [] },
    { id: "i-kofta", categoryId: "c-main", name: L("كفتة مشوية", "Grilled kofta"), description: L("كفتة ضاني على الفحم", "Charcoal lamb kofta"), price: 210, available: true, tags: [], groupIds: ["g-extra"] },
    { id: "i-fattah", categoryId: "c-main", name: L("فتة باللحمة", "Fattah with beef"), description: L("عيش وأرز وخل وتوم ولحمة", "Bread, rice, garlic vinegar, beef"), price: 240, available: false, tags: [], groupIds: [] },
    { id: "i-pepsi", categoryId: "c-drinks", name: L("بيبسي", "Pepsi"), description: L("", ""), price: 25, available: true, tags: [], groupIds: [] },
    { id: "i-lemon", categoryId: "c-drinks", name: L("ليمون بالنعناع", "Lemon mint"), description: L("ليمون فريش", "Fresh lemon"), price: 45, available: true, tags: [], groupIds: [] },
    { id: "i-basbousa", categoryId: "c-dessert", name: L("بسبوسة بالمكسرات", "Basbousa with nuts"), description: L("بسبوسة بالسمن والمكسرات", "Semolina cake with nuts"), price: 60, available: true, tags: [], groupIds: [] },
    { id: "i-ruz", categoryId: "c-dessert", name: L("رز بلبن", "Rice pudding"), description: L("رز بلبن بالفرن", "Baked rice pudding with milk"), price: 50, available: true, tags: [], groupIds: [] },
  ],
  groups: [
    { id: "g-size", name: L("الحجم", "Size"), min: 0, max: 1 },
    { id: "g-extra", name: L("إضافات", "Extras"), min: 0, max: 4 },
  ],
  modifiers: [
    { id: "m-small", groupId: "g-size", name: L("صغير", "Small"), price: 0 },
    { id: "m-large", groupId: "g-size", name: L("كبير", "Large"), price: 20 },
    { id: "m-noonion", groupId: "g-extra", name: L("بدون بصل", "No onion"), price: 0 },
    { id: "m-xsauce", groupId: "g-extra", name: L("صلصة زيادة", "Extra sauce"), price: 10 },
    { id: "m-hot", groupId: "g-extra", name: L("شطة حارة", "Hot chili"), price: 0 },
  ],
};
