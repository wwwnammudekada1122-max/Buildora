"use strict";
const app = document.getElementById("app");
const CATEGORIES = ["fashion", "grocery", "bakery", "electronics", "mobile", "footwear", "cosmetics", "furniture", "general"];
const rupees = (p) => "₹" + (p / 100).toLocaleString("en-IN");

// html`` escapes every inserted value, so shop and customer text can never run as code.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const html = (parts, ...vals) => new Safe(parts.reduce((out, part, i) => {
  const v = vals[i - 1];
  return out + (Array.isArray(v) ? v.map((x) => (x instanceof Safe ? x : esc(x))).join("") : v instanceof Safe ? v : esc(v)) + part;
}));
const show = (view) => { app.innerHTML = view; };

// "" = main site, a name = that shop, null = invalid address
function shopSlug(host, root) {
  const clean = (h) => h.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  const h = clean(host), r = clean(root);
  if (!h.endsWith("." + r)) return "";
  const sub = h.slice(0, -(r.length + 1));
  if (sub === "www") return "";
  return /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(sub) ? sub : null;
}

const C = window.CONFIG;
const slug = shopSlug(location.host, C.ROOT_DOMAIN);
let db;

const friendly = (e) => e.code === "23505" ? "That name or address is already taken."
  : e.code === "23514" ? "Please check the values you entered." : e.message;
const check = ({ data, error }) => { if (error) throw new Error(friendly(error)); return data; };

// Forms use data-do="name"; buttons use data-click="name".
const submits = {}, clicks = {};
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = new FormData(form, e.submitter);
  const buttons = form.querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  try { await submits[form.dataset.do](data, form); }
  catch (err) { alert(err.message); }
  finally { buttons.forEach((b) => (b.disabled = false)); }
});
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-click]");
  if (b) await clicks[b.dataset.click](b.dataset);
});

/* ---------- Shop website (subdomain) ---------- */
let store, cart = {}, filter = "", notice = "";

async function loadStore() {
  const shop = check(await db.from("shops").select("id,name,category,theme_color").eq("slug", slug).maybeSingle());
  if (!shop) return show(html`<div class="card"><h1>Shop not found</h1><p>This shop does not exist or is not published.</p></div>`);
  const categories = check(await db.from("categories").select("id,name").eq("shop_id", shop.id).order("name"));
  const products = check(await db.from("products").select("id,name,price_paise,image_url,category_id")
    .eq("shop_id", shop.id).order("created_at", { ascending: false }));
  store = { shop, categories, products };
  document.title = shop.name;
  document.documentElement.style.setProperty("--brand", shop.theme_color);
  show(html`<div class="hero"><h1>${shop.name}</h1><p>${shop.category}</p></div>
    <div id="list"></div>
    <form data-do="order" id="checkout" class="card hidden">
      <h2 id="total"></h2>
      <input name="name" placeholder="Your name" minlength="2" maxlength="80" required>
      <input name="phone" placeholder="10-digit mobile number" pattern="[6-9][0-9]{9}" required>
      <textarea name="address" placeholder="Delivery address" minlength="8" maxlength="400" required></textarea>
      <button>Place order (pay on delivery)</button>
    </form>
    <p id="notice"></p>`);
  drawCart();
}

// Only the list and total are redrawn, so what the customer typed stays in the form.
function drawCart() {
  const { products, categories } = store;
  const list = products.filter((p) => !filter || p.category_id === filter);
  document.getElementById("list").innerHTML = html`
    <p>${[{ id: "", name: "All" }, ...categories].map((c) =>
      html`<button data-click="filter" data-id="${c.id}" style="opacity:${filter === c.id ? 1 : 0.6}">${c.name}</button> `)}</p>
    <div class="grid">${list.map((p) => html`<div class="card">
      ${p.image_url ? html`<img src="${p.image_url}" alt="${p.name}">` : ""}
      <b>${p.name}</b><div>${rupees(p.price_paise)}</div>
      ${cart[p.id]
        ? html`<div class="row"><button data-click="qty" data-id="${p.id}" data-by="-1">−</button>${cart[p.id]}<button data-click="qty" data-id="${p.id}" data-by="1">+</button></div>`
        : html`<button data-click="qty" data-id="${p.id}" data-by="1">Add</button>`}
    </div>`)}</div>
    ${products.length ? "" : html`<p>Products coming soon.</p>`}`;
  const chosen = products.filter((p) => cart[p.id]);
  document.getElementById("checkout").classList.toggle("hidden", !chosen.length);
  document.getElementById("total").textContent = "Your order: " + rupees(chosen.reduce((s, p) => s + p.price_paise * cart[p.id], 0));
  document.getElementById("notice").textContent = notice;
}
clicks.filter = ({ id }) => { filter = id; drawCart(); };
clicks.qty = ({ id, by }) => { cart[id] = Math.min(99, Math.max(0, (cart[id] || 0) + Number(by))); notice = ""; drawCart(); };
submits.order = async (f, form) => {
  const { data, error } = await db.rpc("place_order", {
    p_slug: slug, p_name: f.get("name"), p_phone: f.get("phone"), p_address: f.get("address"),
    p_items: Object.entries(cart).filter(([, q]) => q > 0).map(([product_id, qty]) => ({ product_id, qty })),
  });
  if (error) throw new Error("Could not place the order. Check your details and try again.");
  cart = {}; form.reset();
  notice = "Order placed. Reference: " + String(data).slice(0, 8);
  drawCart();
};

/* ---------- Main site: login and dashboard ---------- */
let shopId;

function loginView() {
  show(html`<div class="hero"><h1>Buildora</h1><p>Your own shop website at yourshop.buildora.in</p></div>
    <form data-do="auth" class="card">
      <h2>Shop owner login</h2>
      <input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" placeholder="Password (8+ characters)" minlength="8" required>
      <div class="row"><button name="mode" value="login">Log in</button><button name="mode" value="signup">Sign up</button></div>
    </form>`);
}
submits.auth = async (f) => {
  const creds = { email: f.get("email"), password: f.get("password") };
  if (f.get("mode") === "signup") {
    const data = check(await db.auth.signUp({ ...creds, options: { emailRedirectTo: location.origin } }));
    if (!data.session) return alert("Check your email to confirm, then log in.");
  } else check(await db.auth.signInWithPassword(creds));
  await dashboard();
};
clicks.logout = async () => { await db.auth.signOut(); loginView(); };

async function dashboard() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return loginView();
  const shop = check(await db.from("shops").select("*").eq("owner_id", session.user.id).maybeSingle());
  if (!shop) {
    return show(html`<form data-do="createShop" class="card"><h2>Create your shop</h2>
      <input name="name" placeholder="Shop name" minlength="2" maxlength="80" required>
      <input name="slug" placeholder="Web address, e.g. fashion" pattern="[a-z0-9][a-z0-9\\-]{1,30}[a-z0-9]" required>
      <small>Your site: <b>address</b>.${C.ROOT_DOMAIN} (cannot be changed later)</small>
      <select name="category">${CATEGORIES.map((c) => html`<option>${c}</option>`)}</select>
      <button>Create shop</button></form>`);
  }
  shopId = shop.id;
  // Owners can also read other published shops, so always filter by shop_id.
  const categories = check(await db.from("categories").select("id,name").eq("shop_id", shopId).order("name"));
  const products = check(await db.from("products").select("*").eq("shop_id", shopId).order("created_at", { ascending: false }));
  const orders = check(await db.from("orders").select("*, order_items(product_name,qty)").eq("shop_id", shopId)
    .order("created_at", { ascending: false }).limit(50));
  const site = `${location.protocol}//${shop.slug}.${C.ROOT_DOMAIN}`;
  show(html`<div class="row"><h1>${shop.name}</h1><button data-click="logout">Log out</button></div>
    <p>${shop.published ? html`<a href="${site}" target="_blank">${site}</a>` : "Not published yet. Tick Published below."}</p>
    <form data-do="updateShop" class="card"><h2>Website</h2>
      <input name="name" value="${shop.name}" required>
      <label>Colour<input name="theme_color" type="color" value="${shop.theme_color}"></label>
      <label><input type="checkbox" name="published" style="width:auto" ${shop.published ? "checked" : ""}> Published</label>
      <div><button>Save</button></div></form>
    <div class="card"><h2>Categories</h2><p>${categories.map((c) => c.name).join(", ") || "None yet"}</p>
      <form data-do="addCategory" class="row"><input name="name" placeholder="New category" required><button>Add category</button></form></div>
    <div class="card"><h2>Products</h2>
      <form data-do="addProduct">
        <input name="name" placeholder="Product name" required>
        <input name="price" type="number" min="1" step="0.01" placeholder="Price in ₹" required>
        <select name="category_id"><option value="">No category</option>${categories.map((c) => html`<option value="${c.id}">${c.name}</option>`)}</select>
        <input name="image_url" type="url" pattern="https://.*" placeholder="Photo link (https://…), optional">
        <button>Add product</button></form>
      ${products.map((p) => html`<form data-do="updateProduct" class="row">
        <input type="hidden" name="id" value="${p.id}"><b style="flex:1">${p.name}</b>
        <input name="price" type="number" min="1" step="0.01" value="${p.price_paise / 100}" style="width:120px">
        <label><input type="checkbox" name="active" style="width:auto" ${p.active ? "checked" : ""}> Visible</label>
        <button>Save</button></form>`)}</div>
    <div class="card"><h2>Orders</h2>${orders.length ? "" : html`<p>No orders yet.</p>`}
      ${orders.map((o) => html`<form data-do="orderStatus" class="card">
        <input type="hidden" name="id" value="${o.id}">
        <b>${o.customer_name}</b> · ${o.phone} · ${rupees(o.total_paise)}
        <div>${o.address}</div><div>${o.order_items.map((i) => `${i.product_name} × ${i.qty}`).join(", ")}</div>
        <div class="row"><select name="status" style="width:160px">${["new", "confirmed", "delivered", "cancelled"].map((s) =>
          html`<option ${o.status === s ? "selected" : ""}>${s}</option>`)}</select><button>Update</button></div>
      </form>`)}</div>`);
}

const save = async (query) => { check(await query); await dashboard(); };
const paise = (f) => Math.round(Number(f.get("price")) * 100);
submits.createShop = (f) => save(db.from("shops").insert({ slug: f.get("slug").trim().toLowerCase(), name: f.get("name").trim(), category: f.get("category") }));
submits.updateShop = (f) => save(db.from("shops").update({ name: f.get("name").trim(), theme_color: f.get("theme_color"), published: f.get("published") === "on" }).eq("id", shopId));
submits.addCategory = (f) => save(db.from("categories").insert({ shop_id: shopId, name: f.get("name").trim() }));
submits.addProduct = (f) => save(db.from("products").insert({ shop_id: shopId, name: f.get("name").trim(), price_paise: paise(f), category_id: f.get("category_id") || null, image_url: f.get("image_url") || null }));
submits.updateProduct = (f) => save(db.from("products").update({ price_paise: paise(f), active: f.get("active") === "on" }).eq("id", f.get("id")).eq("shop_id", shopId));
submits.orderStatus = (f) => save(db.from("orders").update({ status: f.get("status") }).eq("id", f.get("id")).eq("shop_id", shopId));

/* ---------- Start ---------- */
(async () => {
  if (slug === null) return show(html`<div class="card"><h1>Shop not found</h1></div>`);
  if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY) return show(html`<div class="card"><h1>Setup needed</h1><p>Add your Supabase URL and anon key in config.js.</p></div>`);
  if (!window.supabase) return show(html`<div class="card">Could not load. Check your internet and refresh.</div>`);
  db = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, slug ? { auth: { persistSession: false } } : {});
  try { await (slug ? loadStore() : dashboard()); }
  catch (err) { show(html`<div class="card error">${err.message}</div>`); }
})();
