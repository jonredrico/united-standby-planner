# United Standby Planner

A local web app for planning United-only standby searches. It includes the requested airport universe, multiple origins/destinations, outbound and return schedule inputs, stop filters, party/pass inputs, a projected board-date display, per-cabin result tables, and a Top 30 route view.

## Important live-data limitation

The app is built to retrieve data automatically through a server-side adapter, but it is **not connected to United Flying Together or UADiscount in this package**. No supported API or authorized integration was available to verify, and the app does not use undocumented endpoints, browser scraping, fake availability, or made-up priority rules. Until an approved provider adapter is configured, the app will explicitly report that live data is unavailable.

Do not provide United passwords or MFA codes in ChatGPT. The eventual integration must authenticate server-side using an access method approved by United. Keep secrets out of browser code and source control.

## Run locally

Requires Node.js 18 or newer. No npm packages are required.

```bash
cd united-standby-app
node server.js
```

Open http://127.0.0.1:4173. Local development permits access without a password unless credentials are configured.

## Deploy to Render

This repository is compatible with Render as a Node web service. Create a new **Web Service** from the project files (or connect a Git repository containing this folder), set the start command to `node server.js`, and add these environment variables before making the service public:

- `NODE_ENV=production`
- `STANDBY_APP_USER` = a username you choose
- `STANDBY_APP_PASSWORD` = a long, unique password

Render supplies `PORT`; the server binds to `0.0.0.0`. The app uses HTTP Basic Authentication and returns `503` in production if the credentials are missing. Do not share the service URL and app password publicly. A Render account connection is required to create the live service.

## Connect a data provider

1. Obtain an approved United employee-travel data interface or a supported integration with permission to retrieve flight loads, standby counts/ranks, and UADiscount prices.
2. Implement `getStatus()` and `searchStandby(request)` in a server-side adapter module. Start from `provider/united-adapter.example.js`.
3. Configure the module path and secrets on the server, then restart:

```bash
UA_ADAPTER_MODULE=./provider/united-adapter.js node server.js
```

The app intentionally does not include a credential form. A server-side adapter should use a sanctioned authentication/session flow and should not expose credentials, employee identifiers, or other travelers' personal information to the browser.

## Provider request fields

`searchStandby(request)` receives:

- `carrier`: always `UA`
- `searchMode`: `flights` or `top30`
- `origins`, `destinations`: arrays of airport codes from the supplied allowlist; in Top 30 mode an empty array means all allowed airports for that side
- `tripType`: `one-way` or `round-trip`
- `outbound` and optional `return`: exact departure and arrival dates/times
- `allowedStops`: one or more of `0`, `1`, `2`
- `passenger.partySize`: 1–9
- `passenger.passType`: `personal` or `vacation`
- `passenger.accompaniedByUnitedEmployee`: boolean
- `passenger.boardDate`: computed date for the outbound date
- `passenger.boardDateRule`: base date, anchor calendar date, and one-day-per-day increment
- `permittedAirports`: full allowed airport-code list

## Provider response shape

Return `{ source, routes }`.

```js
{
  source: { retrievedAt: '2026-12-24T18:00:00Z' },
  routes: [{
    routeId: 'provider route key',
    uaDiscountFare: { amount: 123.45, currency: 'USD', display: '$123.45' },
    fareNote: 'per passenger',
    sourceUpdatedAt: '2026-12-24T17:59:00Z',
    journeys: [{
      direction: 'Outbound',
      segments: [{
        carrier: 'UA',
        flightNumber: '123',
        origin: { code: 'SFO' },
        destination: { code: 'HKG' },
        departure: '2026-12-25T08:00:00-08:00',
        arrival: '2026-12-26T14:00:00+08:00',
        stops: 0,
        cabins: {
          'Polaris First': {
            openSeats: 0,
            standbyListed: 2,
            partyRankFirst: 3,
            partyRankLast: 4,
            priorityLabel: 'Provider-computed priority'
          },
          'Polaris Business': { openSeats: 2, standbyListed: 8, partyRankFirst: 4, partyRankLast: 5 },
          'Premium Plus': { openSeats: 1, standbyListed: 3, partyRankFirst: 2, partyRankLast: 3 },
          'Economy Plus': { openSeats: 4, standbyListed: 11, partyRankFirst: 5, partyRankLast: 6 },
          'Economy': { openSeats: 7, standbyListed: 18, partyRankFirst: 8, partyRankLast: 9 }
        }
      }]
    }]
  }]
}
```

The example numbers above document the schema only; they are not live data and are not bundled into the app. `partyRankFirst` and `partyRankLast` should be computed by the provider using United's actual pass-type, employee-accompaniment, and seniority priority rules. The app marks party fit only when both open seats and the party's last position are known. For connections and round trips, fit is evaluated across every segment in the itinerary.

## Seniority date rule implemented

As specified, the app treats 07/08/1999 as the board date on the anchor calendar date 12/24/2026, then advances the board date by one day for each calendar day after that anchor. For example, a departure one day after the anchor uses 07/09/1999. This interpretation is explicit in the UI and request payload; confirm that it matches the intended United seniority calculation before relying on it.

## Scope and security

- Only `UA` segments and the supplied airport allowlist pass the server validation.
- Production hosting requires HTTP Basic Authentication configured with `STANDBY_APP_USER` and `STANDBY_APP_PASSWORD`; the server fails closed if those are missing. TLS is expected to be terminated by the hosting provider. Add rate limiting and any organization-required access controls before enabling a live United adapter.
- Do not store or return the full standby list. The UI only needs aggregate standby counts and the requesting party's rank.
- The app does not infer United priority from seniority alone. The authorized source must return a rank that accounts for the chosen pass and employee-accompaniment status.
