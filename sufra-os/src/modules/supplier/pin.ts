/** Supplier sign-in: email + PIN. Local demo keeps sha256(salted) hashes; Postgres keeps them in a column no client reads. */
import { sha256 } from "@/lib/sha256";

export const supplierPinHash = (supplierUserId: string, pin: string) => "sha256:" + sha256(`sufra-os:supplier-pin:${supplierUserId}:${pin}`);
export const checkSupplierPin = (supplierUserId: string, pin: string, hash: string | undefined | null) => !!hash && supplierPinHash(supplierUserId, pin) === hash;
