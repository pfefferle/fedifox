# Manual test checklist

Prerequisites: `npm start` in this repo (temporary profile; use `npm run start:persist` to keep logins between runs); a WordPress site with the ActivityPub
plugin (`cd ../wordpress-activitypub && wp-env start`, user `admin`, actor
`admin@localhost:8888` — add `allowInsecure: true` to the `createSession({...})`
call in `src/background.js` while testing over http).

## Login
- [ ] Enter `admin@localhost:8888` → WordPress authorization page opens → approve → popup shows the account.
- [ ] Enter an actor URL instead of a handle → same result.
- [ ] Cancel the authorization window → popup shows "was cancelled or failed", no account stored.
- [ ] Enter a host without OAuth (e.g. `example.org`) → "does not advertise an OAuth endpoint".
- [ ] Log out → account gone; log in again → no new client registration (check `storage.local.clientCreds`).

## Discovery
- [ ] Open a WP post → toolbar symbol turns coloured and the symbol appears in the address bar; card shows type + author.
- [ ] Open a WP author page → card shows actor with Follow/Mention.
- [ ] Open a Mastodon status page → discovered via `<link rel="alternate">`.
- [ ] While logged in to mastodon.social, open a remote profile there (`/@user@other.host`) → the actor is discovered (content negotiation must not carry the session cookie).
- [ ] Open a page with only a `Link` header (curl -I to confirm) → discovered.
- [ ] Open a non-fediverse page → "No ActivityPub object found".
- [ ] Open a WP post, close the popup, wait 60 s (event page suspended), open the popup → card must still show.
- [ ] Navigate inside a Mastodon web UI (SPA, no full page load) to a profile or another status → icon colour and card follow the new URL without a reload.
- [ ] With an account whose actor has `endpoints.proxyUrl`: the page URL is never `POST`ed to the proxy (check the network log); only `<link>`/header candidates are.

## Fediverse links
Serve `docs/test-links.md` as a page with clickable links (GitHub removes the `href` of unknown schemes, so the rendered file there does not work).
- [ ] Logged in: click a `web+ap://` link → the toolbar popup opens over the page with the target's card, all buttons; the page does not navigate.
- [ ] Close it and click the toolbar icon → the popup shows the page's own object again, not the link's.
- [ ] Click a `web+follow:` / `?intent=follow` link → only **Follow** is offered, not focused; pressing Enter or Space does nothing; a click follows.
- [ ] Click a `web+like:` link for a post that is already liked → **Unlike** shows, all buttons show.
- [ ] Click an `intent=create` link → compose box is open; Send creates the reply to the link's target.
- [ ] Click the link inside an `<indie-action do="like" with="…">` (HTML in `docs/test-links.md`) → only **Like** is offered for the `with` target; inside `do="bookmark"` the link is followed as usual.
- [ ] Click the button of the last `<indie-action>` there, whose own script cancels the click → the popup opens with **Follow**, and the button's text does not change. The same on a page with the follow button of the ActivityPub plugin: FediFox opens, the plugin's dialog does not.
- [ ] With an account whose session has expired (or whose server's proxy refuses), click a link to a public post → the card still shows, instead of "has no ActivityPub object at this address".
- [ ] Click an `intent=block` link → the card opens, all buttons show.
- [ ] Click an `acct:` and a `fedi://user@host/` link → popup with the actor card.
- [ ] Logged out (reload the page first): click an `acct:` link → FediFox does not react; click a `web+…` link → Firefox opens the popup as a page with only the connect form; after connecting, the card shows.
- [ ] Log in while a page with links is open → the links are taken over without a reload.
- [ ] Paste a `web+follow:…` link into the address bar → the popup opens as a page and asks "Follow …?", with only **Follow** and **Cancel**; Cancel goes back without following.
- [ ] On a Firefox before 149: a clicked link opens the popup as a page instead of over the page.

## Intents (FEP-3b86)
- [ ] Connect an account whose server has no API but lists intents in WebFinger → no authorization window, the popup says "Connected … : actions open on …".
- [ ] With that account on a post → no buttons, a list of links "On <host>"; a click opens the server's page in a new tab with the post filled in.
- [ ] With that as the only account: click a `web+follow:` link → the tab goes straight to the server's follow page. Add a second account → the popup opens instead, with the one link and Cancel below it.
- [ ] Log in to a server with the API and intents → buttons, and the list of links below them.
- [ ] A server with neither → the login error as before.
- [ ] Connect a mastodon.social account → connected without a login; on a post "Follow @author" and "Open", on a profile also "Mention".

## Actions (each: check the WP admin / the target's collections)
- [ ] Like → appears in `…/liked`; button turns to Unlike; Unlike → removed.
- [ ] Share → Announce visible in outbox; Unshare → Undo in outbox.
- [ ] Follow author → appears in `…/following`; Unfollow → removed.
- [ ] In a fresh profile, open an actor that the account already follows → Unfollow works (the `Undo` embeds the `Follow`).
- [ ] In a fresh profile, open a post the account already liked → a disabled "Liked" button, no Unlike.
- [ ] Reply → Create/Note with `inReplyTo` and Mention tag in outbox.
- [ ] Mention actor → Create/Note addressed to the actor.
- [ ] Copy fediverse link → clipboard holds the AP `id`.
- [ ] Context menu Like/Share on a discovered page → same as popup.

## Tokens
- [ ] Set `expiresAt` to now in `storage.local` → next action refreshes silently.
- [ ] Invalidate the refresh token server-side → popup shows "(login required)" and disables actions.
- [ ] Stop the server, then act → "Could not reach …", account is NOT marked "(login required)"; start it again and the next action works.
- [ ] Revoke only the access token server-side → the next action gets a 401, refreshes once and succeeds.

## Chrome
Build with `npm run build:chrome` and load `dist/chrome` unpacked in Chrome 157 or newer.
- [ ] `chrome://extensions` shows no error for FediFox; the toolbar symbol is the grey PNG.
- [ ] Open a Mastodon status page → the toolbar symbol turns coloured; the popup shows the card.
- [ ] Log in → the authorization window opens and comes back to `https://<extension id>.chromiumapp.org/`.
- [ ] Like, share, follow and reply from the popup.
- [ ] Right click on a page with an object → the three FediFox items show; on a page without one they do not, also after switching tabs.
- [ ] "Copy fediverse link" in the context menu puts the object id on the clipboard.
- [ ] Logged in: click a `web+follow:` link and the link inside an `<indie-action>` → the popup opens over the page.
- [ ] Click a fediverse link to a page that only has `<link rel="alternate">` → the card shows (the offscreen document read the page).
- [ ] After a minute without use (the service worker has stopped), the popup still shows the page's object.
