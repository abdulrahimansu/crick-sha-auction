# Snackify — CrickSha module

## Routes

- Public customer store: /snackify
- Owner dashboard: /snackify-admin (linked from CrickSha /admin after owner sign-in)
- The public store accepts orders without customer registration.

## Database

The existing MongoDB configuration is reused. The module creates `snackify_settings` and `snackify_orders` independently of auction collections. Existing owner sessions protect all /api/admin/snackify endpoints. Order totals are calculated from server-side catalog prices and stored as integer paise (INR). Historical OMR orders remain unchanged and continue to display their original currency. Earlier OMR catalog settings retain descriptions and availability, not OMR prices.

## Demo products

| Product | INR (Rs.) |
| -- | --: |
| Face Pack | 250.00 |
| Menthe Leha | 350.00 |
| Protein Powder | 550.00 |

Photo and prices are illustrative. The owner can edit prices, short descriptions and availability in the product settings. Product photos are served locally from public/images/snackify/products.jpg. Replace this image and product presentation with actual approved packaging before commercial launch.

Checkout does not charge the customer. The owner contacts the customer to confirm availability, delivery fee and payment. Dashboard order notifications persist as unread counts and refresh every 15 seconds; optional browser notifications require permission and an open dashboard. Neither background push, WhatsApp nor email delivery is configured.

## Verification

Run `node scripts/snackify-smoke-test.js` for the local end-to-end API integration test with an in-memory database adapter, without using production data. Test against a dedicated MongoDB test database and visually check desktop/mobile before customer launch. Existing Vercel routing uses the same Node.js API and static assets; no new service or package dependency is required.
