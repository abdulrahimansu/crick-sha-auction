# Snackify — CrickSha module

## Routes

- Customer ordering: https://www.cricksha.com/snackify
- Staff login and backend: https://www.cricksha.com/snackify-team
- Owner dashboard: https://www.cricksha.com/snackify-admin (owner account only; linked from CrickSha /admin)

## Staff access

Sign in to CrickSha as the owner, open Snackify, and choose **Team access**. Create a named staff account, choose a username and optionally allow product editing. The generated random temporary password is shown once; share it privately. The staff member must replace it with a password of at least 12 characters on first sign-in. Do not share your CrickSha credentials.

Staff can view orders, customer delivery/contact details, unread alerts, update order and payment statuses, and filter orders. Product editing permission additionally allows adding/editing products, INR pricing, photos and availability. Only the owner can create, disable, enable, reset or change permissions of staff accounts. Disable/reset immediately revokes the session. Staff sessions are separate, revocable, limited to 12 hours and one signed-in device per staff account. Staff accounts cannot access owner/customer administration or create auctions.

## Product catalog and orders

The three existing products and saved settings are preserved. Add new products with name, category, description, price in rupees, and availability. Save the product first, then upload a photo; the browser compresses it to a JPEG. Up to 50 products can be configured. Hiding a product prevents new orders; historical order items/prices remain unchanged. The original sample product photos and pricing remain illustrative until replaced.

Order delivery status is separate from payment status. Payment statuses are **Unpaid**, **Paid**, and **Refunded**; existing orders without a recorded payment status show as Unpaid. Updates are manual records by the owner or staff. This is not a payment gateway and does not collect or refund money automatically. Confirm actual receipt/payment with the customer before marking Paid. Browser notifications require permission and an open dashboard (15-second refresh).

## Database and security

The existing MongoDB configuration is reused. Snackify uses separate collections: `snackify_settings`, `snackify_orders`, `snackify_staff`, and `snackify_product_photos`. The staff API requires its own HttpOnly, SameSite=Strict session cookie, restricted to /api/snackify-team; HTTPS on Vercel. Only salted scrypt password hashes and session token hashes are stored. No credential is shipped in the source code. Login attempts are limited with the existing database-backed rate limits. Owner endpoints still require the existing owner session. Order totals use server-side catalog prices, stored as integer paise (INR); historical OMR orders retain their original amounts/currency. Concurrent catalog changes are checked using a revision token.

## Verification

Run `node scripts/snackify-smoke-test.js` to test existing order and catalog functionality, owner/customer/staff access isolation, forced password change, revocation, permission control, product creation and image upload, stale-price rejection, and payment vs delivery status with an in-memory test database (no production data). Verify frontend login and ordering on desktop/mobile after deployment against the real MongoDB configuration. Existing Vercel routing, database, and Node dependencies are reused; no new service or paid plan is needed.
