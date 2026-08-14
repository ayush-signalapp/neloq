-- Ensure each workspace has at least one super_admin by promoting
-- the earliest active admin in that workspace.
--
-- Must run after 20260209000000_add_super_admin_role.sql.

WITH ranked_admins AS (
  SELECT
    id,
    workspace_id,
    ROW_NUMBER() OVER (
      PARTITION BY workspace_id
      ORDER BY created_at ASC NULLS LAST, id ASC
    ) AS rank_in_workspace
  FROM public.users
  WHERE role = 'admin'::public.user_role
    AND status = 'active'::public.user_status
),
workspaces_without_super_admin AS (
  SELECT ra.workspace_id
  FROM ranked_admins ra
  GROUP BY ra.workspace_id
  HAVING NOT EXISTS (
    SELECT 1
    FROM public.users u2
    WHERE u2.workspace_id = ra.workspace_id
      AND u2.status = 'active'::public.user_status
      AND u2.role = 'super_admin'::public.user_role
  )
)
UPDATE public.users u
SET role = 'super_admin'::public.user_role
FROM ranked_admins r
JOIN workspaces_without_super_admin ws
  ON ws.workspace_id = r.workspace_id
WHERE u.id = r.id
  AND r.rank_in_workspace = 1;
