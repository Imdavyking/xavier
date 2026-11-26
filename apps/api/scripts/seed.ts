import { db } from "../src/lib/db.js";
import { generateKeys } from "../src/lib/keys.js";

const keys = generateKeys();
const m = await db.merchant.create({
  data: {
    name: "Demo Store", email: "merchant@example.com",
    payoutAddress: process.env.DEMO_PAYOUT_ADDRESS ?? "0x0000000000000000000000000000000000000001",
    publishableKey: keys.publishable, secretKeyHash: keys.secretHash, allowClientAmounts: true,
  },
});
console.log({ merchant: m.id, publishableKey: keys.publishable, secretKey: keys.secret });
await db.$disconnect();
