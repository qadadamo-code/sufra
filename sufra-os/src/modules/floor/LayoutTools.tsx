/** Design-mode tools for the area: kind, capacity rules, season switch, saved layouts, table combos, event (banquet) mode. */
import { useState } from "react";
import { CalendarDays, Combine, LayoutTemplate, PartyPopper, Save, Trash2, Trees } from "lucide-react";
import { useDb } from "@/data/hooks";
import type { FloorTemplate, TableCombo, ZoneKind, ZoneRules } from "@/data/floorTypes";
import type { DiningTable, Zone } from "@/data/types";
import { useDict, useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { Badge, Button, Input, Switch } from "@/ui";
import { cmdDict } from "./cmdDict";
import { zoneKindOf, OUTDOOR } from "./command";
import { comboSeatsFrom } from "./core/host";
import { matches, snapshot } from "./core/templates";
import type { Undo } from "./liveOps";

const KINDS: ZoneKind[] = ["indoor", "terrace", "rooftop", "garden", "vip", "private", "bar"];

export function LayoutTools({ zone, branchTables, selectedTables, templates, combos, labels, capacityOf, onZonePatch, onTablesPatch, onApplyTemplate, onBanquet, run, canEdit }: {
  zone: Zone;
  branchTables: DiningTable[];
  selectedTables: DiningTable[];
  templates: FloorTemplate[];
  combos: TableCombo[];
  labels: Map<string, string>;
  capacityOf: (id: string) => number;
  onZonePatch: (p: Partial<Zone>) => void;
  onTablesPatch: (p: Partial<DiningTable>) => void;
  onApplyTemplate: (t: FloorTemplate) => void;
  onBanquet: (guests: number) => void;
  run: (label: string, fn: () => Promise<Undo | void>) => Promise<boolean>;
  canEdit: boolean;
}) {
  const c = useDict(cmdDict);
  const { loc, lang } = useT();
  const db = useDb();
  const [tplName, setTplName] = useState("");
  const [guests, setGuests] = useState("40");
  const kind = zoneKindOf(zone);
  const rules: ZoneRules = zone.rules ?? {};
  const setRule = (k: keyof ZoneRules, v: string) => onZonePatch({ rules: { ...rules, [k]: v === "" ? null : Math.max(0, Number(v) || 0) } });
  const zoneCombos = combos.filter((x) => x.tableIds.some((id) => branchTables.find((t) => t.id === id)?.zoneId === zone.id));
  const selIds = selectedTables.map((t) => t.id);
  const comboExists = selIds.length >= 2 && combos.some((x) => x.tableIds.length === selIds.length && x.tableIds.every((id) => selIds.includes(id)));

  const saveTemplate = () => {
    const name = tplName.trim() || c("kindTpl.custom");
    void run(c("lay.saveAs"), async () => {
      const row = await db.insert("floorTemplates", { branchId: zone.branchId, name: { ar: name, en: name }, kind: "custom", tables: snapshot(branchTables), weekdays: [], dates: [], appliedAt: new Date().toISOString() } as never);
      return () => db.remove("floorTemplates", row.id);
    });
    setTplName("");
  };
  const toggleDay = (t: FloorTemplate, d: number) => {
    const before = t.weekdays;
    const after = before.includes(d) ? before.filter((x) => x !== d) : [...before, d].sort();
    void run(loc(t.name), async () => {
      // a weekday belongs to one layout
      const others = templates.filter((o) => o.id !== t.id && o.weekdays.includes(d) && after.includes(d));
      for (const o of others) await db.update("floorTemplates", o.id, { weekdays: o.weekdays.filter((x) => x !== d) });
      await db.update("floorTemplates", t.id, { weekdays: after });
      return async () => {
        await db.update("floorTemplates", t.id, { weekdays: before });
        for (const o of others) await db.update("floorTemplates", o.id, { weekdays: o.weekdays });
      };
    });
  };
  const saveCombo = () => {
    const seats = comboSeatsFrom(selIds.map(capacityOf));
    const name = selectedTables.map((t) => t.label).join(" + ");
    void run(c("lay.saveCombo", { list: name }), async () => {
      const row = await db.insert("tableCombos", { branchId: zone.branchId, name, tableIds: selIds, seats } as never);
      return () => db.remove("tableCombos", row.id);
    });
  };

  return (
    <div className="space-y-5 p-4">
      <section className="space-y-3">
        <h3 className="flex items-center gap-2 text-[15px] font-bold">
          <Trees className="size-[18px] text-primary" /> {c("lay.title")} · {loc(zone.name)}
          {zone.closed ? <Badge tone="danger" size="sm">{c("lay.closedTag")}</Badge> : null}
        </h3>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={c("lay.kind")}>
          {KINDS.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={!canEdit} onClick={() => onZonePatch({ kind: k })} className={cn("h-9 rounded-full border px-3 text-[13px] font-semibold transition-colors", kind === k ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface hover:border-line-strong")}>
              {c(`kind.${k}`)}
            </button>
          ))}
        </div>
        <Switch checked={!!zone.closed} onChange={(v) => onZonePatch({ closed: v })} label={c("lay.closed")} disabled={!canEdit} />
        {OUTDOOR.includes(kind) || branchTables.some((t) => t.zoneId === zone.id && t.seasonal) ? <Switch checked={!!rules.seasonOff} onChange={(v) => onZonePatch({ rules: { ...rules, seasonOff: v } })} label={c("lay.seasonOff")} disabled={!canEdit} /> : null}
        {selectedTables.length ? <Switch checked={selectedTables.every((t) => t.seasonal)} onChange={(v) => onTablesPatch({ seasonal: v })} label={`${c("lay.seasonal")} (${selectedTables.map((t) => t.label).join("، ")})`} disabled={!canEdit} /> : null}
        <div>
          <p className="mb-1.5 text-[13px] font-bold text-ink-2">{c("lay.rules")}</p>
          <div className="grid grid-cols-2 gap-2">
            <Input label={c("lay.maxCovers")} inputMode="numeric" className="num" placeholder={c("lay.noLimit")} defaultValue={rules.maxCovers ?? ""} onBlur={(e) => setRule("maxCovers", e.target.value)} disabled={!canEdit} key={`mc${zone.id}`} />
            <Input label={c("lay.maxStay")} inputMode="numeric" className="num" placeholder={c("lay.noLimit")} defaultValue={rules.maxStayMin ?? ""} onBlur={(e) => setRule("maxStayMin", e.target.value)} disabled={!canEdit} key={`ms${zone.id}`} />
            <Input label={c("lay.minParty")} inputMode="numeric" className="num" placeholder={c("lay.noLimit")} defaultValue={rules.minParty ?? ""} onBlur={(e) => setRule("minParty", e.target.value)} disabled={!canEdit} key={`mi${zone.id}`} />
            <Input label={c("lay.maxParty")} inputMode="numeric" className="num" placeholder={c("lay.noLimit")} defaultValue={rules.maxParty ?? ""} onBlur={(e) => setRule("maxParty", e.target.value)} disabled={!canEdit} key={`mx${zone.id}`} />
          </div>
        </div>
      </section>

      <section className="space-y-2.5 border-t border-line pt-4">
        <h3 className="flex items-center gap-2 text-[15px] font-bold">
          <LayoutTemplate className="size-[18px] text-primary" /> {c("lay.templates")}
        </h3>
        <p className="text-[12.5px] text-muted">{c("lay.tplHint")}</p>
        <ul className="grid gap-2">
          {templates.map((t) => {
            const inUse = matches(branchTables, t);
            return (
              <li key={t.id} className="rounded-2xl border border-line bg-surface-2/50 p-2.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-bold">{loc(t.name)}</span>
                    <span className="text-[11.5px] text-muted">{c(`kindTpl.${t.kind}`)}</span>
                  </span>
                  {inUse ? (
                    <Badge tone="ok" size="sm" dot>
                      {c("lay.current")}
                    </Badge>
                  ) : (
                    <Button size="sm" variant="soft" onClick={() => onApplyTemplate(t)} disabled={!canEdit}>
                      {c("lay.apply")}
                    </Button>
                  )}
                  {canEdit ? (
                    <button type="button" aria-label={c("lay.update")} title={c("lay.update")} onClick={() => void run(c("lay.update"), async () => { const before = t.tables; await db.update("floorTemplates", t.id, { tables: snapshot(branchTables) }); return () => db.update("floorTemplates", t.id, { tables: before }); })} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-ink">
                      <Save className="size-4" />
                    </button>
                  ) : null}
                  {canEdit ? (
                    <button type="button" aria-label="×" onClick={() => void run(loc(t.name), async () => { await db.remove("floorTemplates", t.id); const { restaurantId: _r, ...rest } = t; void _r; return () => db.insert("floorTemplates", rest as never); })} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger">
                      <Trash2 className="size-4" />
                    </button>
                  ) : null}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1" aria-label={c("lay.days")}>
                  <CalendarDays className="me-1 size-3.5 text-faint" />
                  {[6, 0, 1, 2, 3, 4, 5].map((d) => (
                    <button key={d} type="button" disabled={!canEdit} onClick={() => toggleDay(t, d)} className={cn("h-7 min-w-9 rounded-lg px-1.5 text-[11.5px] font-bold transition-colors", t.weekdays.includes(d) ? "bg-primary text-primary-ink" : "bg-surface text-muted hover:bg-surface-3")}>
                      {c(`day.${d}` as "day.0")}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
        {canEdit ? (
          <div className="flex items-end gap-2">
            <Input label={c("lay.tplName")} value={tplName} onChange={(e) => setTplName(e.target.value)} wrapClassName="flex-1" placeholder={lang === "ar" ? "مثلًا: رمضان" : "e.g. Ramadan"} />
            <Button icon={<Save />} onClick={saveTemplate}>
              {c("lay.saveAs")}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="space-y-2.5 border-t border-line pt-4">
        <h3 className="flex items-center gap-2 text-[15px] font-bold">
          <Combine className="size-[18px] text-primary" /> {c("lay.combos")}
        </h3>
        <p className="text-[12.5px] text-muted">{c("lay.comboHint")}</p>
        {zoneCombos.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {zoneCombos.map((x) => (
              <li key={x.id} className="inline-flex h-9 items-center gap-2 rounded-full border border-line bg-surface ps-3 pe-1 text-[13px] font-semibold">
                <span dir="ltr">{x.tableIds.map((id) => labels.get(id) ?? "?").join(" + ")}</span>
                <span className="num text-muted">{x.seats} {c("lay.seats")}</span>
                {canEdit ? (
                  <button type="button" aria-label="×" onClick={() => void run(x.name, async () => { await db.remove("tableCombos", x.id); const { restaurantId: _r, ...rest } = x; void _r; return () => db.insert("tableCombos", rest as never); })} className="grid size-7 place-items-center rounded-full text-muted hover:bg-danger-soft hover:text-danger">
                    <Trash2 className="size-3.5" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {canEdit && selIds.length >= 2 && !comboExists ? (
          <Button variant="secondary" icon={<Combine />} onClick={saveCombo}>
            {c("lay.saveCombo", { list: selectedTables.map((t) => t.label).join(" + ") })} · {comboSeatsFrom(selIds.map(capacityOf))}
          </Button>
        ) : null}
      </section>

      {canEdit ? (
        <section className="space-y-2.5 border-t border-line pt-4">
          <h3 className="flex items-center gap-2 text-[15px] font-bold">
            <PartyPopper className="size-[18px] text-brass" /> {c("lay.event")}
          </h3>
          <p className="text-[12.5px] text-muted">{c("lay.eventHint")}</p>
          <div className="flex items-end gap-2">
            <Input label={c("lay.guests")} value={guests} onChange={(e) => setGuests(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className="num" wrapClassName="w-32" />
            <Button variant="brass" icon={<PartyPopper />} onClick={() => Number(guests) > 0 && onBanquet(Number(guests))}>
              {c("lay.makeBanquet")}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
