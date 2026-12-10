-- Solo lectura. Ejecutar en SQL Editor del proyecto Supabase U3.
-- No modifica tablas, datos, permisos ni políticas.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'tasks_u3';

select policyname, permissive, roles, cmd, qual as using_condition,
       with_check as check_condition
from pg_policies
where schemaname = 'public' and tablename = 'tasks_u3'
order by policyname;

select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'tasks_u3'
order by grantee, privilege_type;
