// SUFRA_PASSWORD=... npx tsx scripts/gen-bare-seed.ts <out.sql>
// Writes the demo tenant with its structure only (restaurant, branch, staff, floor, menu, constants; no demo
// transactions, stock or books: src/data/bareSeed.ts) as SQL, for the SQL tests in supabase/tests (finance, history,
// hr_docs). The file holds the staff password and PINs, so write it outside the repository.
process.env.TZ = "Africa/Cairo";
const { seedSql } = await import("../src/data/seedSql");
const { buildBareSeed } = await import("../src/data/bareSeed");
const { DEMO_STAFF } = await import("../src/data/demoStaff");
const fs = await import("node:fs");
const out = process.argv[2];
const password = process.env.SUFRA_PASSWORD;
if (!out || !password) throw new Error("usage: SUFRA_PASSWORD=... tsx scripts/gen-bare-seed.ts <out.sql>");
fs.writeFileSync(out, seedSql({ build: buildBareSeed, staff: DEMO_STAFF, password, header: "-- Sufra OS bare tenant seed (generated, tests only). Idempotent: every insert is ON CONFLICT DO NOTHING." }));
console.log("wrote", out);
export {};
