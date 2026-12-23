const chatToggle = document.getElementById('faq-chat-toggle');
const chatPanel = document.getElementById('faq-chat-panel');
const chatClose = document.getElementById('faq-chat-close');
const chatForm = document.getElementById('faq-chat-form');
const chatInput = document.getElementById('faq-chat-input');
const chatMessages = document.getElementById('faq-chat-messages');
const chatSend = document.getElementById('faq-chat-send');

function addChatMessage(message, sender) {
  const bubble = document.createElement('div');
  bubble.className = sender === 'user' ? 'faq-user-message' : 'faq-bot-message';
  bubble.textContent = message;
  chatMessages.appendChild(bubble);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

chatToggle.addEventListener('click', () => {
  chatPanel.classList.toggle('hidden');
  if (!chatPanel.classList.contains('hidden')) chatInput.focus();
});

chatClose.addEventListener('click', () => chatPanel.classList.add('hidden'));

chatForm.addEventListener('submit', async event => {
  event.preventDefault();
  const message = chatInput.value.trim();

  if (!message) return;

  addChatMessage(message, 'user');
  chatInput.value = '';
  chatSend.disabled = true;

  try {
    const response = await fetch('http://127.0.0.1:5001/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message })
    });

    const data = await response.json();

    if (!response.ok) {
      addChatMessage(data.answer || 'Something went wrong. Please try again.', 'bot');
      return;
    }

    addChatMessage(data.answer || 'Sorry, something went wrong. Please try again.', 'bot');
  } catch (error) {
    addChatMessage('The FAQ service is not running. Start the Python chatbot service and try again.', 'bot');
  } finally {
    chatSend.disabled = false;
    chatInput.focus();
  }
});