# Hush! 🤫

**Hush!** is a small tool to facilitate the **sharing of `.env`** files between developers without having to send them over Teams messages. It stores a secret for each of your `.env` files in a **backend** of your choice. Today that's the **AWS Secrets Manager** or an **[Azure Key Vault](https://hush.kernpunkt.de/backends/azure-key-vault)**, and a project can spread its keys over several backends, for example over AWS regions or into a vault, with a [project setting](https://hush.kernpunkt.de/backends/project-setting). [`hush copy`](https://hush.kernpunkt.de/backends/moving-secrets) copies secrets from one backend to another.

With Hush!, you can _finally_ store secrets like API tokens or passwords securely.

If you're unsure where to start using Hush!, we recommend the **[Installation guide](https://hush.kernpunkt.de/getting-started/installation)**. Or maybe you're feeling adventurous and would like to **[deploy your first secret](https://hush.kernpunkt.de/getting-started/deploying-your-first-secret)** or **[take a look at the commands Hush! offers](https://hush.kernpunkt.de/commands)**.

### Built with

![AWS](https://img.shields.io/badge/AWS-%23FF9900.svg?style=for-the-badge&logo=amazon-aws&logoColor=white) ![Azure](https://img.shields.io/badge/azure-%230072C6.svg?style=for-the-badge&logo=microsoftazure&logoColor=white) ![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)

---

## Links

- [Github Repository](https://github.com/kernpunkt/hush)
- [Documentation](https://hush.kernpunkt.de)
