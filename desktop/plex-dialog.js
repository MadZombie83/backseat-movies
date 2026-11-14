const $ = (id) => document.getElementById(id);
let offset = 0;
let next = null;
const previous = [];
let busy = false;

function message(text) {
  $("status").textContent = text;
}
function choices(select, entries) {
  $(select).replaceChildren(
    ...entries.map(
      ({ id, title, year }) =>
        new Option(year ? `${title} (${year})` : title, id),
    ),
  );
}
async function savedMovies() {
  choices("saved", await plex.request("saved"));
}
function update() {
  $("previous").disabled = busy || previous.length === 0;
  $("next").disabled = busy || next === null;
  $("stream").disabled = $("download").disabled = busy || !$("movies").value;
  $("libraries").disabled = $("movies").disabled = busy;
  $("host").disabled = $("remove").disabled = busy || !$("saved").value;
  $("signOut").disabled = $("signIn").disabled = $("servers").disabled = busy;
}
async function run(task) {
  if (busy) return;
  busy = true;
  message("");
  update();
  try {
    await task();
  } catch (error) {
    message(error.message);
  } finally {
    busy = false;
    update();
  }
}
async function movies(start) {
  choices("movies", []);
  const result = await plex.request("movies", {
    library: $("libraries").value,
    offset: start,
  });
  choices("movies", result.movies);
  offset = start;
  next = result.next;
  if (!result.movies.length) message("No movies on this page.");
}
async function selectServer() {
  $("library").hidden = true;
  const libraries = await plex.request("select-server", {
    server: $("servers").value,
  });
  choices("libraries", libraries);
  if (!libraries.length)
    return message("No personal movie libraries are available on this server.");
  $("library").hidden = false;
  previous.length = 0;
  await movies(0);
}
$("servers").onchange = () => void run(selectServer);
async function accountControls() {
  const signedIn = await plex.request("signed-in");
  $("signIn").hidden = signedIn;
  $("signOut").hidden = !signedIn;
  return signedIn;
}
async function openLibraries(action) {
  $("library").hidden = $("serverPicker").hidden = true;
  $("cancelSignIn").hidden = action !== "sign-in";
  message(
    action === "sign-in"
      ? "Finish signing in in your browser, then return to Backseat Movies."
      : "Loading your Plex servers…",
  );
  let result;
  try {
    result = await plex.request(action);
  } finally {
    $("cancelSignIn").hidden = true;
    await accountControls();
  }
  if (!result.servers.length)
    return message("No Plex Media Servers are available to this account.");
  choices("servers", result.servers);
  $("serverPicker").hidden = false;
  message("");
  await selectServer();
  if (result.remembered === false)
    message(
      "Signed in for this run. Secure storage is unavailable on this computer.",
    );
}
$("signIn").onclick = () => void run(() => openLibraries("sign-in"));
$("signOut").onclick = () =>
  void run(async () => {
    await plex.request("sign-out");
    $("library").hidden = $("serverPicker").hidden = true;
    await accountControls();
    message("Signed out of Plex.");
  });
$("cancelSignIn").onclick = () =>
  void plex.request("cancel-sign-in").catch(() => {});
$("libraries").onchange = () =>
  void run(() => {
    previous.length = 0;
    return movies(0);
  });
$("previous").onclick = () =>
  void run(async () => {
    await movies(previous.at(-1));
    previous.pop();
  });
$("next").onclick = () =>
  void run(async () => {
    const start = offset;
    await movies(next);
    previous.push(start);
  });
$("offline").onsubmit = (event) => {
  event.preventDefault();
  void run(() => plex.request("host", { movie: $("saved").value }));
};
$("remove").onclick = () => {
  if (!confirm("Remove this downloaded movie from this device?")) return;
  void run(async () => {
    await plex.request("remove", { movie: $("saved").value });
    await savedMovies();
    message("Download removed.");
  });
};
$("stream").onclick = () =>
  void run(async () => {
    message("Checking whether Plex can stream this movie…");
    await plex.request("stream", { movie: $("movies").value });
  });
$("download").onclick = () =>
  void run(async () => {
    $("cancel").hidden = $("progress").hidden = false;
    $("progress").removeAttribute("value");
    message("Starting download…");
    try {
      await plex.request("download", { movie: $("movies").value });
      await savedMovies();
      message("Saved for offline viewing. Select it under Downloaded movies.");
    } finally {
      $("cancel").hidden = $("progress").hidden = true;
    }
  });
$("cancel").onclick = () => void plex.request("cancel").catch(() => {});
plex.progress((received, total) => {
  $("progress").value = received / total;
  message(
    `${Math.floor(received / 1048576)} of ${Math.ceil(total / 1048576)} MB`,
  );
});
void run(async () => {
  await savedMovies();
  if (await accountControls()) await openLibraries("restore");
});
