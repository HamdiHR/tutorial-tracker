# Environments: production and staging

```
main      = production     -> Vercel "Production"  -> Supabase project  "tutorial-tracker"          (your real data)
staging   = test copy      -> Vercel "Preview"     -> Supabase project  "tutorial-tracker-staging"  (fake data)
feature branches -> pull request into staging -> CI -> merge -> look at the staging URL
staging -> main: one reviewed pull request per promotion
```

Every Vercel build that is not from `main` is a **Preview** build and uses the **staging** database. The sidebar shows an orange **STAGING** tag on those builds.

## How the safety guard works

Each database has a label (`tt_instance`, key `env`). On every Vercel build `scripts/migrate-hosted.js` works out what the build is for (`APP_ENV`, or Vercel's own `VERCEL_ENV`: production = production, preview = staging) and **refuses to migrate** (the build fails, nothing is changed) when:

- the database label is different from the build's environment;
- a staging build meets an **unlabelled database that already has data** (it is treated as production);
- a staging build uses any URL containing the production project ref (`PRODUCTION_PROJECT_REF`);
- the environment cannot be determined, or `APP_ENV` contradicts Vercel's environment.

A brand-new empty database takes the label of the first build that migrates it. The existing production database is labelled `production` by the first production build that contains the guard.

## One-time setup (you do this once, about 20 minutes)

### 1. Create the staging Supabase project
1. https://supabase.com/dashboard -> **New project**. Name: `tutorial-tracker-staging`. Same region as production. Choose a strong database password and **save it** in your password manager.
2. Wait until it is ready. Do not create tables: the first staging build does that.
3. Collect, from **Project Settings -> API** and **Project Settings -> Database -> Connection string**:
   - Project URL (`https://<ref>.supabase.co`)
   - publishable (anon) key
   - service role / secret key
   - the pooled connection string (`POSTGRES_URL`) and the direct/non-pooling one (`POSTGRES_URL_NON_POOLING`), with the password filled in

### 2. Make production variables Production-only (most important step)
Vercel -> project `tutorial-tracker` -> **Settings -> Environment Variables**. For **each** existing variable (`NEXT_PUBLIC_SUPABASE_URL`, the publishable/anon key, `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_SECRET_KEY`, `POSTGRES_URL`, `POSTGRES_URL_NON_POOLING`, `OWNER_EMAIL`, `OWNER_BOOTSTRAP_PASSWORD` if it exists, `SITE_URL` if it exists): click **Edit** and leave only **Production** ticked (untick Preview and Development).
If a variable is managed by the Supabase integration and cannot be edited, tell me before going on.

### 3. Add the staging variables (Preview only)
Add the **same names** again, tick **only Preview**, with the **staging** values from step 1. Also add:

| Name | Value | Scope |
|---|---|---|
| `APP_ENV` | `production` | Production only |
| `APP_ENV` | `staging` | Preview only |
| `PRODUCTION_PROJECT_REF` | the production project ref (the part before `.supabase.co` in the production URL) | Preview only |
| `OWNER_EMAIL` | your email | Preview only |
| `OWNER_BOOTSTRAP_PASSWORD` | a temporary password for the staging owner account (delete it after the first login) | Preview only |
| `APP_TZ` | `Africa/Tunis` | Preview only |

### 4. Supabase auth settings for staging
In the staging project: **Authentication -> URL Configuration**: Site URL = the staging URL (shown in Vercel -> Deployments for the `staging` branch, it looks like `tutorial-tracker-git-staging-<team>.vercel.app`), and add the same URL under Redirect URLs. If you gave production a `SITE_URL` variable, add `SITE_URL` for Preview too.

### 5. First staging build
After the `staging` branch exists on GitHub, Vercel builds it. In the build log look for:
`migrate: environment guard ok (staging: new empty database labelled staging)`.
If it says **REFUSED**, read the reason: it is protecting you. Fix the variable it names; do not work around it.
Then open the staging URL, sign in with the owner email and the temporary password, and delete `OWNER_BOOTSTRAP_PASSWORD` (Preview) in Vercel.

## Daily workflow

1. `git checkout staging && git pull`, then `git checkout -b my-change` (Claude does this for you).
2. Work, run the tests, `npm run release`, push the branch.
3. Open the pull request **into `staging`** (GitHub's link offers the base branch; choose `staging`). CI runs. Merge.
4. Check the staging URL. Staging data is fake: break things freely.

## Promoting staging to production

1. Make sure staging works (checklist of the phase, tests green on `staging`).
2. **Before a promotion that contains a SQL migration:** take a backup of production (Claude gives the exact steps at that moment), and rehearse the migration on staging with a copy of real data.
3. Open the pull request `staging` -> `main`. CI runs. Merge.
4. Vercel deploys production. In the build log look for `environment guard ok (production: ...)`.
5. Look at the live site. Anything wrong: use the rollback below.
6. Merge `main` back into `staging` if `main` received a hotfix meanwhile.

## Hotfixes

Fix on a branch from `main`, pull request into `main`, then merge `main` into `staging` the same day so they do not drift apart.

## Rollback

- **Code:** Vercel -> Deployments -> choose the previous good production deployment -> **Instant Rollback** (or Promote). This changes only the code, not the database.
- **Database:** early migrations in this project are additive, so the older code keeps working with the newer database. Migrations that change existing tables get their own written rollback plan before they are promoted.

## Vercel's Supabase connection can override your staging variables (learned the hard way)
If a staging build is refused with "points at the production project" even though your Preview variables are correct, open the team's **Storage** (or Integrations) page, click the Supabase resource, then **Projects → tutorial-tracker → Configure**. Under **Environments** keep only Production and Development, and untick **Preview** under "Supabase Preview Branch". Otherwise the connection puts the production database into every Preview build, and the guard (rightly) refuses it.
