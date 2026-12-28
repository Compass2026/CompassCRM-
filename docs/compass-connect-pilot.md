# Compass Connect portal pilot

This change ships inactive. The server checks a single portal membership and its original client. Never grant full reporting access to show articles.

## Release

1. Run the isolated migration, portal permission and CRM browser suites. Confirm an unenrolled contact still sees their regular workspace.
2. Apply the pilot migration before the portal release. Check that the access table is empty. The old UI also works when the projection is absent.
3. After approval, verify the existing active leads-only membership with its original client. Enable only that membership using the privileged deployment connection and bound IDs. No enrollment is included in source control.

```sql
insert into public.connect_pilot_access(portal_user_id, client_id)
select u.id, u.client_id from public.portal_users u
join public.crm_lite_settings s on s.client_id = u.client_id
where u.id = $1 and u.client_id = $2 and u.is_active
  and u.access_scope = 'leads_only' and s.enabled and s.portal_enabled and s.workspace_enabled;
```

4. Check exactly one grant. Test the four tabs, lead deep links, notes and communication controls on mobile and desktop. Verify the billing and reporting routes still redirect. Compare published links to the client's own enabled sites. Check that other users retain their previous navigation.
5. For rollback, remove that exact grant with `delete from public.connect_pilot_access where portal_user_id = $1 and client_id = $2` and reload. Existing inquiries and settings are untouched. Restore the previous portal build if needed.

## Scope

Dashboard counts use the Central month of receipt and the current status of each inquiry. The existing newest-200 limit remains visible. Needs attention lists the four most recent new inquiries, not scheduled reminders. Closed inquiries have no inferred sales value. Marketing is limited to published Compass articles on the client's own enabled website domains. No SMS activation, tracking number purchases, publishing or changes to reporting permissions occur here.
