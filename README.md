# Bubble Word (Word Context Saver)

Extensão de navegador: selecione uma palavra em qualquer página, veja as definições do dicionário, entenda o sentido **naquela frase** com ajuda de uma LLM e salve tudo para exportar em CSV.

Idiomas suportados: inglês, francês, italiano, espanhol e chinês (mandarim).

---

## Compatibilidade

Compatível com o **Google Chrome** e outros navegadores modernos baseados em **Chromium** (como Microsoft Edge, Brave e Opera).

---

## Como Configurar

### 1. Configuração

5. Obtenha suas Chaves e guarde nas configurações da extensão:
   - **LLM (Groq - Plano Gratuito):** Obtenha sua chave em [console.groq.com/keys](https://console.groq.com/keys);
   - **Merriam-Webster Learner's Dictionary (Opcional - Inglês):** Crie uma conta gratuita em [dictionaryapi.com](https://dictionaryapi.com) (**importante:** escolha o _Learner's Dictionary_ ao se cadastrar);

---
### 2. Instalar projeto 

Dentro do repositório, acesse *Code* e clique em *Download as ZIP*
<img width="428" height="387" alt="image" src="https://github.com/user-attachments/assets/99b43671-dba3-45e7-9d68-9c5605c1c274" />

### 3. Instalando a Extensão no Navegador

1. Abra o seu navegador (Chrome, Edge, Brave ou Opera) e acesse a página de extensões (ex: `chrome://extensions` ou `edge://extensions`).
2. Ative o **Modo do desenvolvedor** no canto da tela.
3. Clique em **Carregar sem compactação** (ou _Compactada/Descompactada_) e selecione a pasta `/extension` deste repositório.
4. Abra as **Opções** da extensão e informe a URL do seu backend (ex: `http://localhost:8000/api/lookup`).

---

## Chinês

O dicionário de chinês **não vem embutido** no projeto devido ao tamanho do arquivo e questões licenciais. Para habilitá-lo:

1. Acesse o site do MDBG em [mdbg.net](https://www.mdbg.net) e vá em **"CC-CEDICT download"**.
2. Baixe o arquivo compactado do dicionário (`.gz`).
3. Nas opções da extensão ou diretamente na interface de importação, selecione o arquivo baixado (`.gz` ou texto extraído `.u8`/`.txt`). Os dados ficarão salvos apenas no seu navegador de forma privada.

---

## 💡 Como Usar

- **Consultar Palavra:** Selecione qualquer palavra em uma página web e clique no botão flutuante **"Significado"**. A palavra será destacada em amarelo na página e salva automaticamente.
- **Rever Histórico:** Clique no ícone da extensão no navegador para abrir o painel popup. Lá você pode buscar termos salvos, expandir cartões para ver explicações detalhadas ou **exportar tudo para CSV**.
- **Atalho Rápido:** Pressione **Alt+Shift+W** para ativar ou desativar o marcador de palavras instantaneamente na aba atual.
- **Idiomas:** A extensão detecta o idioma automaticamente pela frase ou pelo idioma da página, mas você pode forçar um idioma específico diretamente no seletor do popup.
- **Modo de Chinês:** Selecione caracteres em hanzi (ex: `学习`) **ou pinyin** (ex: `xuéxí` ou `xue2xi2`). Caso busque sem tons, selecione "Chinês (pinyin)" no seletor de idiomas.

---

## 📄 Fontes e Licenças

- **Chinês:** CC-CEDICT (licença CC BY-SA), baixado e gerenciado individualmente por cada usuário.
- **Francês / Italiano / Espanhol:** Wiktionary (licença CC BY-SA), consultado via API pública.
- **Inglês:** Merriam-Webster Learner's Dictionary (chave de propriedade do usuário) e Free Dictionary API.
- **Segurança:** Nenhuma chave secreta de IA ou de dicionário é enviada ou armazenada no código-fonte público da extensão.
