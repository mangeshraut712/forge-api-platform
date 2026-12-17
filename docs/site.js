const cache = new Map(),
  form = document.querySelector("form");
const show = (status, data, note) => {
  document.querySelector("h2").textContent = status;
  document.querySelector("pre").textContent = data;
  document.querySelector("#info").textContent = note;
};
form.onsubmit = (e) => {
  e.preventDefault();
  const [title, key] = Array.from(form.querySelectorAll("input"), (i) =>
    i.value.trim(),
  );
  if (!title || !key)
    return show(
      "Missing field",
      "Enter a title and a key.",
      "Nothing was created.",
    );
  const original = cache.get(key);
  if (original && original.title !== title)
    return show(
      "409 Conflict",
      "This key already identifies a different request.",
      "Choose a new key for a different todo.",
    );
  const todo = original || { id: cache.size + 1, title, completed: false };
  cache.set(key, todo);
  show(
    "201 Created",
    JSON.stringify(todo, null, 2),
    (original ? "Replayed original response" : "New todo") +
      " · Stored todos: " +
      cache.size,
  );
};
document.querySelector("#clear").onclick = () => {
  cache.clear();
  form.reset();
  show("Ready", "Waiting for the first request.", "Stored in this tab only.");
};
