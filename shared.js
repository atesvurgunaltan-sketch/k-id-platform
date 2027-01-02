
"use strict";

// SUPABASE BAĞLANTISI
window.addEventListener("error", event => {
  const status = document.getElementById("authStatus");
  if (status) {
    status.textContent = "JavaScript Hatası: " + event.message;
    status.style.color = "red";
  }
});

const SUPABASE_URL = "https://dtvarvlzmgbzidsgpqaa.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_SjeNT1WRICsHSsZyoiaZ4g_rP6h8bU9";

if (!window.supabase) {
  const status = document.getElementById("authStatus");
  if (status) {
    status.textContent = "Supabase kütüphanesi yüklenemedi. İnternet bağlantısını kontrol edip sayfayı yenile.";
    status.style.color = "red";
  }
  throw new Error("Supabase kütüphanesi yüklenemedi.");
}

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let isAdmin = false;
let pendingFormId = null;
let authUpdateRunning = false;

function message(id, text, color="#7B263A") {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.style.color = color;
}
function clean(value) { return (value || "").trim() || null; }
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[char]);
}
function fileExtension(file) {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : "jpg";
}
async function uploadAvatar(userId, file) {
  if (!file) return null;
  if (!file.type.startsWith("image/")) throw new Error("Lütfen geçerli bir görsel seç.");
  if (file.size > 5 * 1024 * 1024) throw new Error("Fotoğraf en fazla 5 MB olabilir.");
  const path = `${userId}/${crypto.randomUUID()}.${fileExtension(file)}`;
  const { error } = await db.storage.from("profile-photos").upload(path, file, {
    contentType: file.type, upsert: false
  });
  if (error) throw error;
  const { data } = db.storage.from("profile-photos").getPublicUrl(path);
  return data.publicUrl;
}

// HESAP EKRANI
async function updateAccountUI(user) {
  currentUser = user || null;
  const bar = document.getElementById("accountBar");
  const account = document.getElementById("account");

  if (currentUser) {
    bar?.classList.add("active");
    if (account && location.pathname.endsWith("account.html")) { window.location.href = "profile.html"; return; }
    account?.classList.remove("active");
    if (document.getElementById("accountText")) document.getElementById("accountText").textContent =
      "Giriş yapıldı / Logged in: " + (currentUser.user_metadata?.display_name || currentUser.email);
    await checkAdmin();
    await loadWallet();
    await loadInventory();
    if (document.getElementById("profile") && !document.getElementById("profile").classList.contains("hidden")) showProfile();
  } else {
    bar?.classList.remove("active");
    account?.classList.add("active");
    isAdmin = false;
    document.getElementById("adminPanel")?.classList.remove("active");
    document.getElementById("adminLink")?.classList.add("hidden");
    if (document.getElementById("walletText")) document.getElementById("walletText").textContent = "";
    if (document.getElementById("storeBalance")) document.getElementById("storeBalance").textContent = "Giriş yapmalısın.";
    if (document.getElementById("inventoryList")) document.getElementById("inventoryList").textContent = "Envanterini görmek için giriş yap.";
    document.getElementById("profile")?.classList.add("hidden");
  }

  if (pendingFormId && currentUser && document.getElementById(pendingFormId)) {
    const id = pendingFormId;
    pendingFormId = null;
    showForm(id);
  }
}

async function checkAdmin() {
  if (!currentUser) return;
  const { data, error } = await db.from("admin_users").select("user_id")
    .eq("user_id", currentUser.id).maybeSingle();
  isAdmin = !error && !!data;
  document.getElementById("adminPanel")?.classList.toggle("active", isAdmin);
  document.getElementById("adminLink")?.classList.toggle("hidden", !isAdmin);
  if (isAdmin && document.getElementById("adminApplications")) await loadAdminApplications();
}

async function initializeAuth() {
  const { data, error } = await db.auth.getSession();
  if (error) {
    message("authStatus", "Oturum kontrolü başarısız: " + error.message, "red");
    return;
  }
  await updateAccountUI(data.session?.user || null);
}

// Oturum değişimini tek noktadan takip et.
db.auth.onAuthStateChange((event, session) => {
  Promise.resolve().then(() => updateAccountUI(session?.user || null));
});

// KAYIT
document.getElementById("signupForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  const avatarFile = form.elements.avatar.files[0];
  const username = data.username.trim().toLowerCase();

  if (data.password !== data.confirm_password) {
    message("authStatus", "Şifreler eşleşmiyor.", "red"); return;
  }
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    message("authStatus", "Kullanıcı adı 3-20 karakter olmalı; İngilizce harf, rakam ve _ kullan.", "red"); return;
  }
  if (avatarFile && (!avatarFile.type.startsWith("image/") || avatarFile.size > 5*1024*1024)) {
    message("authStatus", "Fotoğraf geçersiz veya 5 MB'dan büyük.", "red"); return;
  }

  const button = form.querySelector("button");
  button.disabled = true;
  message("authStatus", "Hesabın oluşturuluyor...");
  try {
    const { data: result, error } = await db.auth.signUp({
      email: data.email.trim(),
      password: data.password,
      options: {
        emailRedirectTo: window.location.origin,
        data: {
          first_name: data.first_name.trim(),
          last_name: data.last_name.trim(),
          username,
          display_name: data.display_name.trim()
        }
      }
    });
    if (error) throw error;

    let signedInUser = result.user;
    if (result.session && avatarFile) {
      const avatarUrl = await uploadAvatar(result.user.id, avatarFile);
      const { data: updated, error: updateError } = await db.auth.updateUser({
        data: { ...(result.user.user_metadata || {}), avatar_url: avatarUrl }
      });
      if (updateError) throw updateError;
      signedInUser = updated.user;
    }

    if (result.session) {
      message("authStatus", "Hesabın oluşturuldu! K-ID'ye hoş geldin!", "green");
      await updateAccountUI(signedInUser);
    } else {
      message("authStatus", avatarFile
        ? "Kayıt başarılı! E-postanı doğrula. Profil fotoğrafını giriş yaptıktan sonra ekleyebilirsin."
        : "Kayıt başarılı! E-postana gönderilen doğrulama bağlantısına tıkla.", "green");
    }
    form.reset();
  } catch (error) {
    message("authStatus", "Kayıt başarısız: " + error.message, "red");
  } finally { button.disabled = false; }
});

// GİRİŞ
document.getElementById("loginForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  const button = form.querySelector("button");
  button.disabled = true;
  message("authStatus", "Giriş yapılıyor...");
  try {
    const { data: result, error } = await db.auth.signInWithPassword({
      email: data.email.trim(), password: data.password
    });
    if (error) throw error;
    await updateAccountUI(result.user);
    message("authStatus", "Başarıyla giriş yaptın!", "green");
    form.reset();
  } catch (error) {
    message("authStatus", "Giriş başarısız: " + error.message, "red");
  } finally { button.disabled = false; }
});

// ÇIKIŞ
async function logout() {
  const { error } = await db.auth.signOut();
  if (error) { alert(error.message); return; }
  document.querySelectorAll(".application-form").forEach(el => el.classList.remove("active"));
  pendingFormId = null;
  message("authStatus", "Başarıyla çıkış yaptın.", "green");
  document.getElementById("account")?.scrollIntoView({behavior:"smooth"});
}

// BAŞVURU FORMU GÖSTER
function showForm(id) {
  if (!currentUser) {
    pendingFormId = id;
    message("authStatus", "Başvuru yapmak için önce giriş yapmalısın.", "red");
    if (!document.getElementById("account")) { window.location.href = "account.html"; return; }
    document.getElementById("account")?.classList.add("active");
    document.getElementById("account")?.scrollIntoView({behavior:"smooth"});
    return;
  }
  document.querySelectorAll(".application-form").forEach(el => el.classList.remove("active"));
  document.getElementById(id).classList.add("active");
  document.getElementById(id).scrollIntoView({behavior:"smooth"});
}

// BAŞVURU GÖNDER
async function submitApplication(formId, table, statusId, required, optional) {
  if (!currentUser) { message(statusId, "Önce giriş yapmalısın.", "red"); return; }
  const form = document.getElementById(formId);
  const button = form.querySelector("button");
  const data = Object.fromEntries(new FormData(form));
  button.disabled = true;
  message(statusId, "Başvuru gönderiliyor...");
  try {
    const record = { user_id: currentUser.id, status: "pending" };
    required.forEach(key => { record[key] = (data[key] || "").trim(); });
    optional.forEach(key => { record[key] = clean(data[key]); });
    if (record.member_count !== undefined) {
      record.member_count = record.member_count === null ? null : Number(record.member_count);
    }
    const { error } = await db.from(table).insert(record);
    if (error) throw error;
    message(statusId, "Başvurun gönderildi! Yönetici onayı bekleniyor.", "green");
    form.reset();
  } catch (error) {
    message(statusId, "Başvuru gönderilemedi: " + error.message, "red");
  } finally { button.disabled = false; }
}
document.getElementById("companyApplication")?.addEventListener("submit", e => {
  e.preventDefault();
  submitApplication("companyApplication","company_applications","companyStatus",
    ["company_name","logo_url","description","ceo_name"],["contact_info","social_media"]);
});
document.getElementById("groupApplication")?.addEventListener("submit", e => {
  e.preventDefault();
  submitApplication("groupApplication","group_applications","groupStatus",
    ["group_name","members"],["company_name","member_count","debut_date","concept","logo_url"]);
});
document.getElementById("soloApplication")?.addEventListener("submit", e => {
  e.preventDefault();
  submitApplication("soloApplication","solo_applications","soloStatus",
    ["stage_name","artist_name"],["company_name","debut_date","music_genre","photo_url"]);
});

// ONAYLANMIŞ ŞİRKETLER VE SANATÇILAR
async function loadPublicProfiles() {
  const companyBox = document.getElementById("companyList");
  const artistBox = document.getElementById("artistList");
  if (!companyBox && !artistBox) return;
  if (companyBox) {
  const {data: companies, error: companyError} = await db.from("company_applications")
    .select("company_name,logo_url,description").eq("status","approved");
  companyBox.innerHTML = "";
  if (companyError) companyBox.textContent = "Şirketler henüz yüklenemedi.";
  else if (!companies?.length) companyBox.textContent = "Henüz onaylanmış şirket yok.";
  else companies.forEach(item => {
    const div = document.createElement("div"); div.className = "item";
    div.innerHTML = `<h3>${escapeHTML(item.company_name)}</h3><p>${escapeHTML(item.description)}</p>`;
    companyBox.appendChild(div);
  });

  }
  if (!artistBox) return;
  const {data: groups, error: groupError} = await db.from("group_applications")
    .select("group_name,company_name,members,logo_url").eq("status","approved");
  const {data: solos, error: soloError} = await db.from("solo_applications")
    .select("stage_name,company_name,artist_name,music_genre,photo_url").eq("status","approved");
  artistBox.innerHTML = "";
  if (groupError || soloError) { artistBox.textContent = "Sanatçılar henüz yüklenemedi."; return; }
  if (!groups?.length && !solos?.length) { artistBox.textContent = "Henüz onaylanmış sanatçı yok."; return; }
  (groups || []).forEach(item => {
    const div = document.createElement("div"); div.className = "item";
    div.innerHTML = `<h3>${escapeHTML(item.group_name)}</h3><p>Şirket: ${escapeHTML(item.company_name || "Bağımsız")}</p><p>Üyeler: ${escapeHTML(item.members)}</p>`;
    artistBox.appendChild(div);
  });
  (solos || []).forEach(item => {
    const div = document.createElement("div"); div.className = "item";
    div.innerHTML = `<h3>${escapeHTML(item.stage_name)}</h3><p>Karakter: ${escapeHTML(item.artist_name)}</p><p>Tür: ${escapeHTML(item.music_genre || "-")}</p>`;
    artistBox.appendChild(div);
  });
}

// ETKİNLİKLER
async function loadEvents() {
  const box = document.getElementById("eventList");
  if (!box) return;
  const {data, error} = await db.from("events").select("*").eq("status","published")
    .order("event_date", {ascending:true});
  box.innerHTML = "";
  if (error) { box.textContent = "Etkinlik sistemi veritabanı kurulumu bekliyor."; return; }
  if (!data?.length) { box.textContent = "Henüz etkinlik bulunmuyor."; return; }
  data.forEach(event => {
    const div = document.createElement("div"); div.className = "item";
    div.innerHTML = `<h3>${escapeHTML(event.title)}</h3>
      <p>${escapeHTML(event.description)}</p><p>${escapeHTML(event.event_date || "Tarih açıklanmadı")}</p>
      <p>${escapeHTML(event.location || "")}</p>
      <p class="price">${Number(event.price || 0) === 0 ? "Ücretsiz" : Number(event.price) + " RP"}</p>`;
    const button = document.createElement("button");
    button.textContent = "Etkinliğe Katıl";
    button.addEventListener("click", () => joinEvent(event.id));
    div.appendChild(button); box.appendChild(div);
  });
}
async function joinEvent(eventId) {
  if (!currentUser) {
    message("authStatus", "Etkinliğe katılmak için giriş yapmalısın.", "red");
    if (!document.getElementById("account")) { window.location.href = "account.html"; return; }
    document.getElementById("account")?.classList.add("active");
    document.getElementById("account")?.scrollIntoView({behavior:"smooth"});
    return;
  }
  const {data, error} = await db.rpc("join_paid_event", {p_event_id:eventId});
  if (error) alert(error.message);
  else if (data?.success) {
    alert(data.paid === 0 ? "Etkinliğe başarıyla katıldın!" : "Katıldın! " + data.paid + " RP ödendi.");
    await loadWallet(); await loadEvents();
  } else alert(data?.message || "Etkinliğe katılım tamamlanamadı.");
}

// CÜZDAN
async function loadWallet() {
  if (!currentUser) return;
  const {data, error} = await db.from("wallets").select("balance")
    .eq("user_id",currentUser.id).maybeSingle();
  if (error) {
    if (document.getElementById("walletText")) document.getElementById("walletText").textContent = "Bakiye sistemi kuruluyor.";
    return;
  }
  const balance = data?.balance ?? 0;
  if (document.getElementById("walletText")) document.getElementById("walletText").textContent = "RP Bakiyesi: " + balance;
  if (document.getElementById("storeBalance")) document.getElementById("storeBalance").textContent = balance + " RP";
  if (document.getElementById("profileWallet")) document.getElementById("profileWallet").textContent = balance + " RP";
}

// MAĞAZA
async function loadProducts() {
  const box = document.getElementById("productList");
  if (!box) return;
  const {data, error} = await db.from("store_products").select("*")
    .eq("active",true).order("created_at",{ascending:false});
  box.innerHTML = "";
  if (error) { box.innerHTML = '<div class="card">Mağaza veritabanı kurulumu bekliyor.</div>'; return; }
  if (!data?.length) { box.innerHTML = '<div class="card">Henüz ürün bulunmuyor.</div>'; return; }
  data.forEach(product => {
    const div = document.createElement("div"); div.className = "card";
    if (product.image_url) {
      const img = document.createElement("img");
      img.src = product.image_url; img.alt = product.name || "Ürün";
      img.style.cssText = "width:100%;max-height:170px;object-fit:contain";
      div.appendChild(img);
    }
    const title = document.createElement("h3"); title.textContent = product.name; div.appendChild(title);
    const desc = document.createElement("p"); desc.textContent = product.description || ""; div.appendChild(desc);
    const price = document.createElement("p"); price.className = "price"; price.textContent = product.price + " RP"; div.appendChild(price);
    const button = document.createElement("button"); button.textContent = "Satın Al";
    button.addEventListener("click", () => buyProduct(product.id)); div.appendChild(button);
    box.appendChild(div);
  });
}
async function buyProduct(productId) {
  if (!currentUser) {
    alert("Satın almak için önce giriş yapmalısın.");
    if (!document.getElementById("account")) { window.location.href = "account.html"; return; }
    document.getElementById("account")?.classList.add("active");
    document.getElementById("account")?.scrollIntoView({behavior:"smooth"});
    return;
  }
  if (!confirm("Bu ürünü satın almak istiyor musun?")) return;
  const {error} = await db.rpc("purchase_product", {p_product_id:productId});
  if (error) { alert("Satın alma başarısız: " + error.message); return; }
  alert("Ürün başarıyla satın alındı!");
  await loadWallet(); await loadInventory();
}

// ENVANTER
async function loadInventory() {
  if (!currentUser) return;
  const box = document.getElementById("inventoryList") || document.getElementById("profileInventory");
  if (!box) return;
  const {data,error} = await db.from("user_inventory")
    .select("id,quantity,store_products(name,description)").eq("user_id",currentUser.id);
  if (error) { box.textContent = "Envanter sistemi kurulumu bekliyor."; return; }
  box.innerHTML = "";
  if (!data?.length) box.textContent = "Envanterin henüz boş.";
  else data.forEach(item => {
    const div = document.createElement("div"); div.className = "item";
    div.textContent = (item.store_products?.name || "Ürün") + " — Adet: " + item.quantity;
    box.appendChild(div);
  });
  if (document.getElementById("profileInventory") && box.id !== "profileInventory") document.getElementById("profileInventory").innerHTML = box.innerHTML;
}

// YÖNETİCİ BAŞVURULARI
async function loadAdminApplications() {
  if (!isAdmin) return;
  const box = document.getElementById("adminApplications");
  if (!box) return;
  box.textContent = "Başvurular yükleniyor...";
  const tables = [
    ["company_applications","Şirket Başvuruları"],
    ["group_applications","Grup Başvuruları"],
    ["solo_applications","Solo Başvuruları"]
  ];
  box.innerHTML = "";
  for (const [table,titleText] of tables) {
    const heading = document.createElement("h3"); heading.textContent = titleText; box.appendChild(heading);
    const {data,error} = await db.from(table).select("*").order("created_at",{ascending:false});
    if (error) { const p = document.createElement("p"); p.textContent = error.message; box.appendChild(p); continue; }
    if (!data?.length) { const p = document.createElement("p"); p.textContent = "Başvuru bulunamadı."; box.appendChild(p); continue; }
    data.forEach(app => {
      const div = document.createElement("div"); div.className = "item";
      const name = app.company_name || app.group_name || app.stage_name || "Başvuru";
      const h = document.createElement("h4"); h.textContent = name; div.appendChild(h);
      const details = document.createElement("details");
      const summary = document.createElement("summary"); summary.textContent = "Başvuru detayları"; details.appendChild(summary);
      const pre = document.createElement("pre"); pre.style.whiteSpace = "pre-wrap"; pre.textContent = JSON.stringify(app,null,2); details.appendChild(pre);
      div.appendChild(details);
      const status = document.createElement("p"); status.textContent = "Durum: " + (app.status || "pending"); div.appendChild(status);
      for (const [value,label] of [["approved","Onayla"],["rejected","Reddet"]]) {
        const button = document.createElement("button"); button.textContent = label;
        button.addEventListener("click", async () => {
          if (!confirm(name + " başvurusunu " + label.toLowerCase() + "mak istiyor musun?")) return;
          const {error:updateError} = await db.from(table).update({status:value}).eq("id",app.id);
          if (updateError) alert(updateError.message);
          else { alert("Başvuru güncellendi."); await loadAdminApplications(); await loadPublicProfiles(); }
        });
        div.appendChild(button);
      }
      box.appendChild(div);
    });
  }
}

// YÖNETİCİ ETKİNLİK EKLEME
document.getElementById("eventForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!isAdmin || !currentUser) { message("eventStatus","Bu işlem için yönetici yetkisi gerekiyor.","red"); return; }
  const form = e.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  const price = Number(data.price);
  if (!Number.isInteger(price) || price < 0 || price > 400) {
    message("eventStatus","Etkinlik ücreti 0-400 RP arasında olmalı.","red"); return;
  }
  const button = form.querySelector("button"); button.disabled = true;
  const {error} = await db.from("events").insert({
    title:data.title.trim(), description:clean(data.description), event_date:clean(data.event_date),
    location:clean(data.location), price, owner_id:currentUser.id, status:"published"
  });
  if (error) message("eventStatus",error.message,"red");
  else { message("eventStatus","Etkinlik eklendi!","green"); form.reset(); await loadEvents(); }
  button.disabled = false;
});

// YÖNETİCİ ÜRÜN EKLEME
document.getElementById("productForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!isAdmin) { message("productStatus","Bu işlem için yönetici yetkisi gerekiyor.","red"); return; }
  const form = e.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  const price = Number(data.price);
  if (!Number.isInteger(price) || price < 1 || price > 400) {
    message("productStatus","Ürün fiyatı 1-400 RP arasında olmalı.","red"); return;
  }
  const button = form.querySelector("button"); button.disabled = true;
  const {error} = await db.from("store_products").insert({
    name:data.name.trim(), description:clean(data.description),
    image_url:clean(data.image_url), price, active:true
  });
  if (error) message("productStatus",error.message,"red");
  else { message("productStatus","Ürün mağazaya eklendi!","green"); form.reset(); await loadProducts(); }
  button.disabled = false;
});

// PROFİL
function showProfile() {
  if (!document.getElementById("profile")) { window.location.href = "profile.html"; return; }
  document.querySelectorAll("main.container > section").forEach(section => {
    section.classList.add("hidden");
    section.classList.remove("active");
  });
  const profile = document.getElementById("profile");
  profile.classList.remove("hidden");
  if (!currentUser) { window.location.href = "account.html"; return; }
  const metadata = currentUser.user_metadata || {};
  document.getElementById("profileDisplayName").textContent = metadata.display_name || "İsimsiz";
  document.getElementById("profileUsername").textContent = "@" + (metadata.username || "kullanici");
  document.getElementById("profileEmail").textContent = "E-posta: " + (currentUser.email || "");
  document.getElementById("profileFullName").textContent =
    "Ad Soyad: " + (metadata.first_name || "") + " " + (metadata.last_name || "");
  loadProfileData();
  profile.scrollIntoView({behavior:"smooth", block:"start"});
}
function showProfileEditor() {
  if (!currentUser) return;
  const form = document.getElementById("profileForm");
  const metadata = currentUser.user_metadata || {};
  form.elements.display_name.value = metadata.display_name || "";
  form.elements.username.value = metadata.username || "";
  document.getElementById("profileEditor").classList.remove("hidden");
}
document.getElementById("profileForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  if (!currentUser) return;
  const form = e.currentTarget;
  const button = form.querySelector("button");
  const displayName = form.elements.display_name.value.trim();
  const username = form.elements.username.value.trim().toLowerCase();
  const avatarFile = form.elements.avatar.files[0];
  if (!displayName) { message("profileStatus","Görünen ad boş olamaz.","red"); return; }
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    message("profileStatus","Kullanıcı adı 3-20 karakter olmalı.","red"); return;
  }
  button.disabled = true; message("profileStatus","Profil güncelleniyor...");
  try {
    let avatarUrl = currentUser.user_metadata?.avatar_url || null;
    if (avatarFile) avatarUrl = await uploadAvatar(currentUser.id, avatarFile);
    const {data,error} = await db.auth.updateUser({
      data: {...(currentUser.user_metadata || {}), display_name:displayName, username, avatar_url:avatarUrl}
    });
    if (error) throw error;
    currentUser = data.user;
    document.getElementById("profileDisplayName").textContent = displayName;
    document.getElementById("profileUsername").textContent = "@" + username;
    if (avatarUrl) document.getElementById("profileAvatar").src = avatarUrl;
    message("profileStatus","Profilin başarıyla güncellendi!","green");
  } catch (error) {
    message("profileStatus","Hata: " + error.message,"red");
  } finally { button.disabled = false; }
});

async function loadProfileData() {
  if (!currentUser) return;
  const metadata = currentUser.user_metadata || {};
  const avatar = document.getElementById("profileAvatar");
  let savedAvatar = metadata.avatar_url || null;
  if (!savedAvatar) {
    const {data: profile} = await db.from("profiles").select("avatar_url")
      .eq("id", currentUser.id).maybeSingle();
    savedAvatar = profile?.avatar_url || null;
  }
  if (savedAvatar) avatar.src = savedAvatar;
  else avatar.removeAttribute("src");

  const {data: wallet} = await db.from("wallets").select("balance")
    .eq("user_id",currentUser.id).maybeSingle();
  document.getElementById("profileWallet").textContent = (wallet?.balance ?? 0) + " RP";
  await loadInventory();
}

// MENÜ
function openProfileFromMenu() {
  toggleMenu();
  showProfile();
}

function toggleMenu() {
  document.getElementById("sideMenu").classList.toggle("open");
  document.getElementById("menuOverlay").classList.toggle("show");
}

// SİTEYİ BAŞLAT
async function startSite() {
  if (!window.supabase) {
    message("authStatus","Supabase kütüphanesi yüklenemedi. İnternet bağlantını kontrol et.","red");
    return;
  }
  await initializeAuth();
  if (document.getElementById("profile") && currentUser) showProfile();
  else if (document.getElementById("profile") && !currentUser) { window.location.href = "account.html"; return; }
  await loadPublicProfiles();
  await loadEvents();
  await loadProducts();
}
startSite();
