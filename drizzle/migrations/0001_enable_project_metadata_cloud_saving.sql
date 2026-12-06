GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO authenticated;
GRANT ALL ON public.projects TO service_role;
REVOKE ALL ON public.projects FROM anon;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.projects IS 'Active owner-scoped project metadata and edit state; original project media stays on device.';
CREATE INDEX IF NOT EXISTS projects_owner_updated_idx ON public.projects (user_id, updated_at DESC);