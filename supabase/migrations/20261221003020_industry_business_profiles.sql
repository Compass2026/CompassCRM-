-- Add only assigned industry platforms; never change the nine core slots or
-- infer agency access from a public listing. Preserve any existing record.
alter table public.client_business_profiles
  drop constraint client_business_profiles_provider_check,
  add constraint client_business_profiles_provider_check check (provider in (
    'apple_business_connect', 'bbb', 'nextdoor', 'foursquare', 'yellow_pages',
    'manta', 'yelp', 'bing_places', 'chatgpt_business',
    'owens_corning', 'houzz', 'tesla_installers', 'linkedin_company'
  ));

insert into public.client_business_profiles (client_id, provider, profile_url, scope_note)
select c.id, profile.provider, profile.profile_url, profile.scope_note
from (values
  ('102d3b20-2795-44ae-bd64-d1e43916291c'::uuid, 'owens_corning',
    'https://www.owenscorning.com/en-us/roofing/contractors/contractor-profile/234319',
    'Public Wentzville profile matches the business and website. It shows 636-297-6935; the client site uses 636-459-9328. Check whether this is an intentional tracking number before changing anything. Compass management access is not verified.'),
  ('db9009c2-a04b-4e93-843f-e20c49263b5b'::uuid, 'houzz',
    'https://www.houzz.com/professionals/interior-designers-and-decorators/ginger-huff-interiors-pfvwus-pf~973201230',
    'Public Houzz profile matches Ginger Huff Interiors in Edwardsville and the client website. Compass management access is not verified.'),
  ('d94cfde2-0751-4002-a149-c83b4c6c956d'::uuid, 'houzz', null,
    'No exact public Houzz match confirmed for the St. Louis/Lake of the Ozarks Show Me Design + Build. Confirm an existing profile with the client before creating one.'),
  ('70211d71-d9f4-46ab-abe2-ef39c41591fb'::uuid, 'tesla_installers', null,
    'Official Tesla directory entry not confirmed for the US Logic Solar. The similarly named Australian installer is unrelated; do not use that listing. Keep service coverage unconfirmed.'),
  ('3eaa3389-2a33-4004-837c-8aef90404410'::uuid, 'linkedin_company', null,
    'No exact public LinkedIn Company Page confirmed for BHG Safety Partners LLC. Confirm the business page and current administrators before creating a page.')
) as profile(client_id, provider, profile_url, scope_note)
join public.clients c on c.id = profile.client_id
on conflict (client_id, provider) do nothing;
