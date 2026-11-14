const form = document.querySelector("form");
const address = document.querySelector("#address");
const status = document.querySelector("#status");
const button = form.querySelector("button");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = "Connecting…";
  try {
    status.textContent = await window.backseatJoin.connect(address.value);
  } catch {
    status.textContent =
      "Could not connect. Check the host address and try again.";
  } finally {
    button.disabled = false;
  }
});

const find = document.querySelector("#find");
find.onclick = async () => {
  const list = document.querySelector("#hosts");
  const note = document.querySelector("#discoveryStatus");
  list.replaceChildren();
  find.disabled = true;
  note.textContent = "Looking for hosts on your Wi-Fi…";
  try {
    const hosts = await window.backseatJoin.findHosts();
    note.textContent = hosts.length
      ? "Choose a host, then enter its room code."
      : "No hosts found. Enter the host’s IP address and port below.";
    for (const host of hosts) {
      const item = document.createElement("li");
      const join = document.createElement("button");
      join.textContent = "Join " + host;
      join.onclick = () => {
        address.value = host;
        form.requestSubmit();
      };
      item.append(join);
      list.append(item);
    }
  } catch {
    note.textContent =
      "Discovery unavailable. Enter the host’s IP address and port below.";
  } finally {
    find.disabled = false;
  }
};
