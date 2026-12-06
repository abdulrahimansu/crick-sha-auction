# Crick Sha Bidding App

An ASP.NET Core MVC application for running player auctions for cricket, football, esports, or any other game. The sport, event details, participant counts, roster limits, and pricing can all be changed from the browser.

## Run on Windows

1. Extract this ZIP to `D:\Crick_Sha_bidding_App`.
2. Open `Crick_Sha_bidding_App.sln` in Visual Studio 2022 with the **ASP.NET and web development** workload and the **.NET 8 SDK**.
3. Press **F5**. Open **/admin**, sign in as the owner (see **Owner and customer accounts** below), and create a customer account. Sign in to the home page with that account to run an auction, or use **Sample auction** in the admin panel.

From PowerShell you can instead run:

```powershell
cd D:\Crick_Sha_bidding_App
dotnet run
```

Open **http://localhost:5183**. The sample creates an isolated auction with four teams, six fictional players, and one active lot.

## Run an auction

1. Choose **Create tournament**. Set the tournament name, game, presenter, date and time, venue, logo, team and player limits, icon rules, currency or points label, budgets, base prices, and bid increment.
2. Add your teams and players. Each player profile has a name, club name, place, batting style, bowling style, contact number, photo, and icon status. Opening prices come from the tournament base price in Settings.
3. Open **Share links**. Send each team its own bidding link. Send the **Spectator display** link for read-only viewing. Keep the host recovery link private.
4. Open a player from the queue. Teams can bid from their own devices and the host can enter bids on their behalf. Mark the player sold, hold the lot to revisit it, or close a lot without bids as unsold. A held or unsold lot starts fresh when reopened.
5. Check **Teams** for rosters, figures spent, and balances. Export the lot history from **Results**.

The server validates bids against the latest lot, minimum increment, team budget, and roster limits. If two people bid concurrently from the same state, one bid can win and the other client receives a prompt to refresh and retry.

## Player registration

Each tournament has one **player registration link**. Copy it from **Player Pool** (or **Teams**, or **Share links**) and send it to players. Players open it on their phones, fill in name, club name, batting style, bowling style, contact number, optional photo, and agree to the consent line. They join the tournament's **Player Pool** immediately, and the host sees their contact number on the player card (contact numbers are never sent to teams or spectators).

- (Node.js/Vercel version) Registration stays open while bidding is running. It closes by itself only when the player limit is reached or when the auction finishes. The host can also close or reopen it at any time. (The ASP.NET version still closes registration when the first lot opens.)
- (Node.js/Vercel version) The owner can press **Reopen** next to a finished or timed-out auction in the admin panel. The auction becomes live again with everything it holds; if its time window had run out, it is extended by the account's window.
- A phone number can register only once. If the host removes a player who has no auction activity, that phone number can register again.
- Registrations are stored with the auction in MongoDB (the auction's document). Each connection is limited to 12 registrations per hour.

## Connect multiple devices

All devices must be able to reach the **same running server**. For a trusted LAN, run the application on Windows using the LAN interface:

```powershell
dotnet run --no-launch-profile --urls "http://0.0.0.0:5183"
```

On the host browser, open `http://<windows-lan-ip>:5183`. Generate the team links from that address so participants can reach it. Permit inbound TCP 5183 on the Windows **Private** firewall profile if needed. Keep this LAN option on a trusted network.

For an internet event, host the MVC app behind HTTPS on a Windows server and use that HTTPS address to generate the links. Auctions can only be created from a customer account issued by the owner, so no creation key is needed. Team and host links function as private access keys. If you run behind a reverse proxy, forward the client IP so sign-in throttling works per user.

## Owner and customer accounts

You (the owner) host the app on one server and issue accounts to your customers.

- Open `/admin` and sign in with the owner credentials. Set them with environment variables `Admin__Username` and `Admin__Password` (or in `appsettings.json`). In the **Development** environment only, `appsettings.Development.json` supplies `owner` / `owner-dev-change-me` for local testing. **Change this before any real use and never run production as Development.**
- Set `Admin__WhatsApp` to your number in international format without `+` (for example `96890000000`). Customers whose account has expired see **Contact admin on WhatsApp**.
- In the admin panel, **Create account** generates a username and password (shown once, with a **Send on WhatsApp** button). Each account may create **one auction** (you can change the count) that stays open for **3 days** by default (set per account).
- The auction ends when the customer presses **Finish auction**, or when the time window passes. After that the auction is read-only for everyone (hosts, teams and spectators). The customer can still sign in, view everything, and export results, but **creating a new auction is disabled**.
- Each account has three limits: **auctions**, **tournaments** (own teams and players plus the Score Board, no bidding) and **matches** in total (blank = unlimited). Press **Edit limits** next to an account to change them; enter the total allowed, including what was already used. Deleted matches still count as used. You can also disable an account, reset its password, or delete an account that has never created an auction.
- **Usage report** (button at the top of the admin panel) shows, for a date range, how many auctions, tournaments and matches each customer created. Enter your price per auction, tournament and match to get the amount due per customer, then download it as Excel or CSV, or print it. Prices are remembered in your browser.
- Account data is kept in the MongoDB `accounts` collection (passwords are salted hashes). Admin actions are logged in the `audit` collection.

## Data storage

All data (auctions, player registrations, customer accounts and the owner's audit log) is stored in **MongoDB**. The app needs a MongoDB connection string:

- Local development: `appsettings.Development.json` points to `mongodb://localhost:27017` (install MongoDB Community Server, or put a MongoDB Atlas connection string there).
- Production: set `Mongo__ConnectionString` (and optionally `Mongo__Database`, default `crickSha`) as environment variables on the server. The app refuses to start without it.
- Moving old file data: if you have the old `App_Data` folder, set `Mongo__ImportFrom` to its path, start the app once, then remove that setting. The import never overwrites existing records, so running it again is harmless.
- Backups: use MongoDB Atlas backups, or `mongodump` for a local server.
- Each MongoDB document is limited to 16 MB. Photos are capped at about 270 KB each, so an auction with many full-size photos can reach that limit.
- Run one server process per database. Auction updates are written with revision checks as before.


## Hosting on Vercel (Node.js version)

Vercel cannot run ASP.NET Core, so the repo also contains a Node.js version of the same site that uses the same MongoDB data:

- `public/` holds the pages and static files (a copy of `wwwroot/` plus the three pages from `Views/Home/`). If you change `wwwroot/` or the views, copy the change into `public/`.
- `api/[...path].js` and `server/` hold the API (a port of the ASP.NET controllers and stores).
- `vercel.json` publishes `public/` and maps `/register` and `/admin` to their pages.

### MongoDB collections (Node.js version)

The Node.js version creates its database layout automatically on first start (or run `npm run db:init` with `MONGODB_URI` set):

| Collection | Contents |
| --- | --- |
| `users` | Everyone who can sign in: the owner (`role: "owner"`, `_id: "owner"`) and the customer accounts the owner issues (`role: "customer"`). `username` is unique and lowercase. Passwords are salted PBKDF2 hashes. |
| `auctions` | One document per auction: teams, players, bids and player registrations. |
| `matches` | Score Board matches, one document each (teams, innings, ball-by-ball events), linked to an auction by `roomId`. |
| `audit` | Owner and customer activity log. |
| `ratelimits` | Sign-in throttling and registration limits (entries expire by themselves). |

- The owner is stored as a user too. When `ADMIN_USERNAME` and `ADMIN_PASSWORD` are set on the server they are the source of truth: changing the password there takes effect immediately and the stored hash refreshes on the next owner sign-in. If they are not set, the owner stored in `users` signs in.
- Customers who were saved in the old `accounts` collection are copied into `users` automatically, and the old collection is renamed `accounts_legacy`.
- Importing the old JSON files from `App_Data`: `MONGODB_URI="..." npm run db:import -- path\to\App_Data` (auctions, `accounts.json` and `admin-audit.log`; existing records are never overwritten).
- `scripts/smoke-test.js` runs an end-to-end check of the API against a running server and its database.
- The ASP.NET version (below) still uses the `accounts` collection, so run either the ASP.NET or the Node.js version against a database, not both.

Import the repository in Vercel and add these environment variables (Project > Settings > Environment Variables), then redeploy:

| Name | Value |
| --- | --- |
| `MONGODB_URI` | Your MongoDB Atlas connection string (allow `0.0.0.0/0` in Atlas network access) |
| `MONGODB_DB` | `crickSha` |
| `ADMIN_USERNAME` | Owner login name |
| `ADMIN_PASSWORD` | Owner password |
| `ADMIN_WHATSAPP` | Your number in international format without `+`, for example `96890000000` |
| `SESSION_SECRET` | A long random string that signs the sign-in cookie |

To try it locally: `npm install`, set the same variables, then `node server/dev.js` and open http://localhost:3000.
Vercel limits a request or response to about 4.5 MB, so keep player photos small (the site already shrinks them).

The Docker/Cloud Run version (`Dockerfile`) keeps working unchanged.
