-- Name the two MCP caps the plan card actually draws (ADR-0155).
--
-- A new connection is checked against the inbound or the outbound limit, not
-- the old combined row, so those are the two labels the page shows. The
-- `(شهريًّا)` suffix names the window the card draws the meters in. The legacy
-- `mcp_connected_apps` row keeps its name: its caps are wide open, no new
-- connection is checked against it, and the card no longer meters it.
--
-- Rollback:
--   update public.plan_limits
--      set label_ar = 'تطبيقات MCP الواردة', updated_at = now()
--    where key = 'mcp_inbound_apps';
--   update public.plan_limits
--      set label_ar = 'تطبيقات MCP الصادرة', updated_at = now()
--    where key = 'mcp_outbound_apps';

update public.plan_limits
   set label_ar = 'تطبيقات MCP (شهريًّا)',
       updated_at = now()
 where key = 'mcp_inbound_apps';

update public.plan_limits
   set label_ar = 'تطبيقات خارجيَّة (شهريًّا)',
       updated_at = now()
 where key = 'mcp_outbound_apps';
