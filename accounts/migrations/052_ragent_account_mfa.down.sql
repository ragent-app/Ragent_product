do $$
begin
  if exists (select 1 from ragent_password_credentials where mfa_state ?| array['passkey','email','totp']) then
    raise exception 'Cannot drop active Ragent login factors';
  end if;
end;
$$;
drop index if exists ragent_passkey_id_unique;
alter table ragent_password_credentials drop column if exists mfa_state;
