// Stand-in for the Supabase Auth schema in isolated PostgreSQL fixtures.
export const authJwt = `
  create function auth.jwt() returns jsonb language sql stable as $jwt$
    select coalesce(nullif(current_setting('request.jwt.claim', true), ''),
                    nullif(current_setting('request.jwt.claims', true), ''))::jsonb
  $jwt$;
`;
