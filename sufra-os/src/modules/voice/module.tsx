import { lazy } from "react";
import { AudioLines } from "lucide-react";
import { defineModule } from "../types";

/**
 * Voice & Conversations (spec: docs/spec/voice-conversations.md) — «المنيو المقروء والمسموع، دردشة صوتية، واتساب».
 *
 *   /voice                          audible menu + voice waiter preview, voice usage (every staff role)
 *   /voice/dictation                waiter dictation → POS ticket after review (waiter.use / pos.use)
 *   /voice/kitchen                  spoken late-ticket & rush alerts (kitchen.view)
 *   /voice/notes                    manager voice notes on hall tasks (write: staff.manage, read: everyone)
 *   /settings/voice                 every voice setting (view: settings.view, edit: settings.edit)
 *   /r/:slug/voice, /r/:slug/t/:code/voice   public: audible menu + voice waiter (guest layout, no sign-in)
 *
 * The WhatsApp board / analytics / automations live under /messages (tabs added to the messaging module's page).
 */
export default defineModule({
  id: "voice",
  status: "ready",
  icon: AudioLines,
  title: { ar: "الصوت", en: "Voice" },
  description: { ar: "منيو بيتقري ويتسمع، جرسون صوتي، إملاء الطلبات وتنبيهات المطبخ بالصوت", en: "Readable & audible menu, voice waiter, order dictation and spoken kitchen alerts" },
  permission: "hr.self",
  nav: { path: "/voice", group: "service", order: 66 },
  keywords: ["voice", "صوت", "اسمع", "speak", "audio", "dictation", "إملاء", "accessibility", "سهولة الوصول", "مايك", "mic"],
  routes: [
    { path: "/voice/*", element: lazy(() => import("./VoiceHub")) },
    { path: "/settings/voice", element: lazy(() => import("./staff/VoiceSettingsPage")), permission: "settings.view", title: { ar: "الصوت", en: "Voice" } },
    { path: "/r/:restaurantSlug/voice", element: lazy(() => import("./guest/VoiceGuestPage")), layout: "guest" },
    { path: "/r/:restaurantSlug/t/:tableCode/voice", element: lazy(() => import("./guest/VoiceGuestPage")), layout: "guest" },
  ],
  data: ["voiceNotes", "voiceSessions", "conversationNotes"],
});
