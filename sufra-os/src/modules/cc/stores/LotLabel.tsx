/**
 * ملصق الدفعة والصلاحية / ملصق مكان التخزين: same size and style as the expiry stickers, printed on the sticker printer
 * (or the browser's print dialog). The QR holds the lot (or the bin) so a scan finds it again.
 */
import { qrMatrix } from "@/lib/receipt/qr";
import { labelSizes, printStickers, savedLabelShift, savedLabelSize, stickerBox, stickerMm, type LabelShift, type LabelSize } from "@/modules/cc/costing/Label";

export interface LotSticker { name: string; sku: string; lot: string; received: string; expires: string | null; qty: string; place: string; storeType: string }
const d2 = (s: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "—");

function Sticker({ title, big, rows, qr, size, shift }: { title: string; big: string; rows: [string, string][]; qr: string; size: LabelSize; shift?: LabelShift }) {
  const mm = stickerMm(size, true);
  const m = qrMatrix(qr, "L");
  return (
    <div dir="rtl" className="mfg-label" style={stickerBox(size, mm, true, shift)}>
      <div style={{ display: "flex", justifyContent: "space-between", borderBottom: `${mm(0.3)} solid #000`, paddingBottom: mm(0.5), gap: mm(1.5) }}>
        <span dir="ltr" style={{ fontSize: mm(3), fontWeight: 800, letterSpacing: "0.1em" }}>SUFRA</span>
        <span style={{ fontSize: mm(2.9), fontWeight: 800, whiteSpace: "nowrap" }}>{title}</span>
      </div>
      <div style={{ fontSize: mm(4.3), fontWeight: 800, lineHeight: 1.15, margin: `${mm(0.6)} 0 ${mm(0.4)}`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{big}</div>
      <div style={{ display: "flex", gap: mm(2), flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: mm(1.2), fontSize: mm(2.7) }}>
              <span style={{ fontWeight: 500, whiteSpace: "nowrap" }}>{k}</span>
              <span style={{ fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{v}</span>
            </div>
          ))}
        </div>
        <svg viewBox={`0 0 ${m.size} ${m.size}`} shapeRendering="crispEdges" style={{ width: mm(16), height: mm(16), alignSelf: "center", flexShrink: 0 }} aria-hidden>
          <path d={m.path} fill="#000" />
        </svg>
      </div>
    </div>
  );
}

export function LotLabel({ s, size, shift }: { s: LotSticker; size: LabelSize; shift?: LabelShift }) {
  return <Sticker title={`دفعة${s.storeType ? ` · ${s.storeType}` : ""}`} big={s.name} size={size} shift={shift} qr={`SUFRA-LOT|${s.sku}|${s.lot}|${s.expires ?? ""}`}
    rows={[["الدفعة", s.lot], ["استلام", d2(s.received)], ["صلاحية", d2(s.expires)], ["الكمية · المكان", `${s.qty}${s.place ? ` · ${s.place}` : ""}`]]} />;
}
export function BinLabel({ code, name, place, size, shift }: { code: string; name: string; place: string; size: LabelSize; shift?: LabelShift }) {
  return <Sticker title="مكان تخزين" big={code} size={size} shift={shift} qr={`SUFRA-BIN|${code}`} rows={[["الاسم", name || "—"], ["المخزن", place]]} />;
}

export function printLotLabels(list: LotSticker[], copies = 1) {
  const size = savedLabelSize(labelSizes());
  const shift = savedLabelShift();
  return printStickers(size, list.flatMap((s, i) => Array.from({ length: Math.max(1, Math.min(50, copies)) }, (_, k) => <LotLabel key={`${i}-${k}`} s={s} size={size} shift={shift} />)));
}
export function printBinLabels(list: { code: string; name: string; place: string }[]) {
  const size = savedLabelSize(labelSizes());
  const shift = savedLabelShift();
  return printStickers(size, list.map((b) => <BinLabel key={b.code} {...b} size={size} shift={shift} />));
}
