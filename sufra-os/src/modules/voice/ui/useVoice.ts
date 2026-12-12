/** Staff-side hooks: the restaurant's voice / conversation settings (settings.voice, settings.conversations). */
import { useCallback, useMemo } from "react";
import { useBranch } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { ConversationSettings, Dialect, VoiceSettings } from "@/data/voiceTypes";
import { conversationSettingsOf, dialectFor, normalizeVoice, voiceSettingsOf } from "../lib/settings";
import { readDevice } from "./prefs";

export function useVoiceSettings() {
  const db = useDb();
  const branch = useBranch();
  const row = useLive("settings").data[0] ?? null;
  const voice = useMemo(() => voiceSettingsOf(row), [row]);
  const conv = useMemo(() => conversationSettingsOf(row), [row]);
  const dialect: Dialect = readDevice().dialect ?? dialectFor(voice, branch?.id ?? null);

  const saveVoice = useCallback(
    async (next: VoiceSettings) => {
      if (!row) return;
      const v = normalizeVoice(next);
      await db.update("settings", row.id, { voice: v });
      await db.audit("settings.voice", "settings", row.id, { before: voiceSettingsOf(row), after: v });
    },
    [db, row],
  );
  const saveConversations = useCallback(
    async (next: ConversationSettings) => {
      if (!row) return;
      await db.update("settings", row.id, { conversations: next });
      await db.audit("settings.conversations", "settings", row.id, { before: conversationSettingsOf(row), after: next });
    },
    [db, row],
  );
  return { row, voice, conv, dialect, saveVoice, saveConversations, ready: !!row };
}
