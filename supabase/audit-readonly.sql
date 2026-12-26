-- Run manually in SQL editor. Read-only inventory, not a migration.
select schemaname, tablename, rowsecurity from pg_tables where schemaname='public';
select schemaname,tablename,policyname,roles,cmd,qual,with_check from pg_policies where schemaname='public';
select table_schema,table_name,grantee,privilege_type from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated','PUBLIC');
select n.nspname,p.proname,p.prosecdef from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosecdef;
