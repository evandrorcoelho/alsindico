# ALSindico

App para Mac que controla as finanças do condomínio: receitas por apartamento (taxa de condomínio, fundo de reserva, taxa extra), despesas, investimentos do caixa e o balancete mensal.

## Instalar

1. Abra `dist/ALSindico-1.0.0-arm64.dmg` e arraste o **ALSindico** para **Aplicativos**.
2. Na primeira vez, se o macOS avisar que o app não é de um desenvolvedor identificado: clique com o botão direito no app → **Abrir** → **Abrir**.

## Começando

1. **Configurações** — nome do condomínio, CNPJ, data de início do controle e saldo da conta corrente nessa data.
2. **Apartamentos** — "Gerar vários…" (ex.: `101-104, 201-204`) com taxa e fundo de reserva; informe o nome do condômino e outros nomes que aparecem nos PIX.
3. **Investimentos** — cadastre o CDB/poupança com o saldo na data de início.
4. **Importar extrato** — exporte o extrato do Inter em **OFX** (ou CSV) e selecione o arquivo.

## Duplicados

- Linhas de extrato já importadas são ignoradas automaticamente (pode importar períodos sobrepostos).
- Se um lançamento manual bate com uma linha do extrato (mesmo valor, data próxima), o app avisa e sugere **mesclar**: fica um só lançamento com sua classificação e os dados do banco.
- Ao digitar um lançamento manual parecido com um existente, o app também pergunta.
- Configurações → "Verificar lançamentos duplicados" revisa tudo.

## Backup

Automático na frequência escolhida (padrão: diário, mantendo os 30 últimos) e ao fechar o app se houve alterações.
Pasta padrão: `~/Documents/ALSindico Backups` — recomendável trocar para uma pasta do iCloud Drive.
Restaurar: Configurações → Backup (antes de restaurar, um backup dos dados atuais é gerado).

Dados ficam em `~/Library/Application Support/ALSindico/dados.json`.

## Versão artefato do Claude

O mesmo app roda como artefato privado no claude.ai (dados no banco do artefato, só o dono e editores acessam;
backups automáticos guardados no próprio artefato e arquivo `.json` para baixar).

```bash
npm run artifact   # gera artifact/alsindico.html (um único arquivo) para publicar
```

## Desenvolvimento

```bash
npm install
npm start          # roda em modo desenvolvimento
npm test           # testes da lógica (extrato, duplicados, balancete)
npm run dist       # gera o .dmg e .zip em dist/
node scripts/seed.js /tmp/alsindico-demo   # dados de demonstração (use com ALSINDICO_DATA_DIR)
```
