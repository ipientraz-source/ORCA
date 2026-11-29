-- Turunkan Captain jadi rider biasa, tanpa harus menunjuk Captain pengganti lebih dulu. Hanya Super-admin.
-- Sebelumnya satu-satunya cara adalah "Ganti Captain" (tunjuk_captain), yang menurunkan Captain lama otomatis hanya bila ada penggantinya.
--
-- Yang terjadi: orangnya tetap ada (nama, kode MTR, DS, status, jadwal, absensi, dan riwayatnya utuh), perannya menjadi rider, dan emailnya DIKOSONGKAN
-- (rider masuk dengan Kode MTR, bukan email; penjaga riders_peran_email juga tidak membolehkan rider beremail). Semua DS yang ia pegang jadi "Belum ada Captain"
-- sampai ditunjuk yang baru. Akun login (auth.users) tidak dihapus, tetapi tanpa baris riders beremail itu ia tidak dikenali ORCA dan tidak punya akses apa pun.

create function turunkan_captain(p_rider uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_peran text; v_nama text; v_email text; v_kosong int := 0;
begin
  if not is_super() then raise exception 'Hanya Super-admin'; end if;
  select peran, nama, email into v_peran, v_nama, v_email from riders where id = p_rider for update;
  if not found then raise exception 'Orang tidak ditemukan'; end if;
  if v_peran <> 'captain' then raise exception 'Hanya Captain yang bisa diturunkan jadi rider dari sini'; end if;
  update ds set captain_id = null where captain_id = p_rider;
  get diagnostics v_kosong = row_count;
  update riders set peran = 'rider', email = null where id = p_rider;
  insert into log_aktivitas (captain_id, aksi, detail)
    values (me(), 'captain jadi rider', v_nama || ' (' || coalesce(v_email, 'tanpa email') || '), ' || v_kosong || ' DS kehilangan Captain');
  return v_kosong;
end $$;

revoke execute on function turunkan_captain(uuid) from public, anon;
grant execute on function turunkan_captain(uuid) to authenticated;
