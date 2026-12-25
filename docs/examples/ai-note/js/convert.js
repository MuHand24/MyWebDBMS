const input = document.getElementById('celsius');
const result = document.getElementById('result');

function convert() {
  const text = input.value.trim();
  const celsius = Number(text);
  result.textContent = text && Number.isFinite(celsius)
    ? `${celsius} °C = ${Math.round((celsius * 9 / 5 + 32) * 10) / 10} °F`
    : '請輸入數字。';
}

document.getElementById('convert').addEventListener('click', convert);
for (const button of document.querySelectorAll('[data-preset]')) {
  button.addEventListener('click', () => {
    input.value = button.dataset.preset;
    convert();
  });
}
convert();
