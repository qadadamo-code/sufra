import { KitchenScreen } from "./KitchenPage";
import { AutoReady } from "./AutoReady";
import { PushRelay } from "@/modules/cc/hall/PushRelay";
import { DeviceGate } from "@/modules/cc/devices/DeviceGate";

/** /kds — the same kitchen display, chrome-less for a wall TV / tablet (outside the app shell, so it runs its own auto-ready). */
export default function KdsKiosk() {
  return (
    <>
      <AutoReady />
      <PushRelay />
      <DeviceGate where="kitchen"><KitchenScreen kiosk /></DeviceGate>
    </>
  );
}
