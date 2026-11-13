const form = document.querySelector("form");
const address = document.querySelector("#address");
const status = document.querySelector("#status");
const button = document.querySelector("button");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = "Connecting…";
  try {
    status.textContent = await window.backseatJoin.connect(address.value);
  } catch {
    status.textContent = "Could not connect. Check the host address and try again.";
  } finally {
    button.disabled = false;
  }
});
