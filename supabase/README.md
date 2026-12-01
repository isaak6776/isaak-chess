# Online chess setup

The GitHub Pages app is a static frontend. Real accounts, matchmaking, player counts, realtime updates, and trusted clocks require a Supabase project.

## Configure the backend

1. Create a Supabase project and enable email/password authentication.
2. From the repository root, link the Supabase CLI to that project and apply the database migration:

   ```sh
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

3. Deploy the server-authoritative game function:

   ```sh
   supabase functions deploy online-game
   ```

   Keep the service-role key in Supabase's function environment only. The function uses Supabase's `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` environment values; never expose the service-role key in the frontend or GitHub Pages.

## Configure GitHub Pages

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as repository Actions variables. The Pages workflow passes them to the Vite build; the anon key is intended for browser use, and authorization depends on the database policies and authenticated session.

For local development, copy `.env.example` to `.env.local` and fill in the project URL and anon key.

Until the frontend variables are configured and the migration/function are deployed, the online page intentionally shows setup instructions instead of simulated player counts or matchmaking.
