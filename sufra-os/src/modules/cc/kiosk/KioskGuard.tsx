/** a device in kiosk mode never shows the staff screens: it goes back to /kiosk */
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { kioskMode } from "./setup";

export function KioskGuard() {
  const nav = useNavigate();
  useEffect(() => {
    if (kioskMode()) nav("/kiosk", { replace: true });
  });
  return null;
}
