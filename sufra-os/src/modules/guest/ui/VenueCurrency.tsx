import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { setVenueCurrency, type Currency } from "@/lib/money";
import { useGuestService } from "./context";

/**
 * Wraps every public /r/:restaurantSlug/* page: amounts there are in the VENUE's currency, whatever staff
 * session is open in the same browser (QA SUF-01). Renders children only once the currency is known, so a
 * page never flashes the wrong one; an unknown slug falls through (the page shows its own "not found").
 */
export function VenueCurrency({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const { restaurantSlug = "" } = useParams();
  const svc = useGuestService();
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    svc.venue(restaurantSlug).then(
      (v) => {
        if (!live) return;
        setVenueCurrency((v?.currency as Currency | undefined) ?? null);
        setReady(restaurantSlug);
      },
      () => live && setReady(restaurantSlug),
    );
    return () => {
      live = false;
      setVenueCurrency(null);
    };
  }, [svc, restaurantSlug]);
  return <>{ready === restaurantSlug ? children : fallback}</>;
}
