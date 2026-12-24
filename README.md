# More Butter for Mum

A shopping helper with two sides:

- **Mum's app** – a bright picture screen with categories (For Jasmine, Essentials, Dinners, Desserts, Treats, Household). Tapping a picture puts it on the shared list.
- **Sort Mother Out** – the shared shopping list sorted by aisle, the house walk-round by location, the editor for products, pictures and categories, and the history of past shops.

It runs on a Cloudflare Worker with a D1 database. Each side is reached through a secret link (`/m/<MUM_KEY>/` and `/a/<ADMIN_KEY>/`). The keys are Worker secrets and are never committed.

## Develop

```sh
npm install
printf 'MUM_KEY="mumtest"\nADMIN_KEY="admintest"\n' > .dev.vars
npm run db:local      # create the local database
npm run dev           # http://localhost:8790/a/admintest/ and /m/mumtest/
```

## Deploy

```sh
npm run db:remote     # apply any new migrations
npm run deploy
```
