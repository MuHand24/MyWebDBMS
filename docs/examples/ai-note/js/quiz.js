const element = (id) => document.getElementById(id);
let questions = [];
let index = 0;
let score = 0;

function show() {
  const { question, choices, correct } = questions[index];
  element('question').textContent = `第 ${index + 1} 題（共 ${questions.length} 題）：${question}`;
  element('answer').textContent = '';
  element('next').hidden = true;
  element('choices').replaceChildren(...choices.map((choice, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = choice;
    button.addEventListener('click', () => {
      for (const other of element('choices').children) other.disabled = true;
      if (i === correct) score += 1;
      element('answer').textContent = `${i === correct ? '答對了！' : `答錯了，正確答案是 ${choices[correct]}。`}目前答對 ${score} 題。`;
      element('next').hidden = index === questions.length - 1;
    });
    return button;
  }));
}

element('next').addEventListener('click', () => {
  index += 1;
  show();
});

fetch('data/quiz.json')
  .then((response) => response.json())
  .then((data) => {
    questions = data;
    show();
  })
  .catch(() => {
    element('question').textContent = '題目讀取失敗，請確認 data/quiz.json 在筆記資料夾裡。';
  });
