# Premiers pas avec Oh My Dev Company

[Toutes les langues](../README.md) · [English](../../../README.md) · [한국어](../../../README.ko.md)

Oh My Dev Company (OMDC) est une application pour Windows x64 qui permet de piloter une équipe de développement composée d’agents IA. Décrivez votre objectif au responsable technique IA, examinez le plan proposé et décidez quand lancer la tâche. Vous pouvez suivre les contributions de chaque agent et consulter les conclusions d’une vérification indépendante.

**L’interface est disponible uniquement en anglais et en coréen.** Ce guide reprend les libellés de l’interface anglaise.

[![Liste des tâches et conversation du projet de démonstration de gestion des commandes, en anglais](../../images/office-en-130.jpg)](../../tour-en.md#workspace)

[Voir d’autres captures de l’interface en anglais (v1.3.0)](../../tour-en.md)

**Aperçu de la version 1.4.0 (pas encore publiée)**

Plusieurs agents ayant le même rôle peuvent travailler en parallèle. Vous pouvez suivre la consommation de chaque agent. Les tests d’interaction dans le navigateur comparent l’état avant et après l’action. Un résultat d’intégration continue inconnu reste à vérifier.

**Check test environment** affiche les prérequis locaux. Pour exécuter toute la suite Vitest, vous pouvez autoriser un seul paquet de confiance par commit de base. Le script de test doit être exactement `vitest run`. Les commandes shell arbitraires sont exclues.

## Installation et mise à jour sous Windows

**Avant une mise à jour**, fermez OMDC. Dans `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`, sauvegardez la base de données, les fichiers associés et les copies de travail à conserver. Excluez le dossier `codex-home`, qui contient les données d’authentification.

1. Téléchargez l’archive ZIP pour Windows x64 et le fichier `.sha256` de la [dernière version stable](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest). Vérifiez que l’empreinte SHA-256 de l’archive correspond à celle du fichier.
2. Extrayez toute l’archive dans un nouveau dossier sur votre PC. OMDC nécessite Microsoft Edge WebView2. Windows peut afficher un avertissement car l’exécutable ne porte pas de signature numérique.
3. Ouvrez `omdc.exe` et choisissez **English** au premier démarrage. Dans **Settings → Language · 한국어**, vous pourrez régler séparément la langue de l’interface et celle des réponses de l’IA.

## Découvrir le projet de démonstration

Choisissez **Open sample project** pour explorer une tâche simulée dans une autre fenêtre, sans vous connecter. Si vous avez déjà des projets, lancez `.\omdc.exe --demo` depuis le dossier où vous avez extrait l’archive.

- Ouvrez une tâche et sélectionnez **Workflow** pour suivre le passage d’un agent à l’autre et voir les corrections demandées lors de la revue.
- Dans **Final report**, vous verrez d’abord les modifications, les résultats des vérifications et les risques qui subsistent. Après examen, sélectionnez **Mark complete** pour clôturer la tâche.

Les noms de l’organigramme sont des pseudonymes attribués aux agents IA. Vous pouvez modifier les noms et les rôles dans **Team & roles**. L’emploi de ces noms n’implique aucune participation ni approbation des personnes citées.

## Travailler sur votre propre projet

1. Revenez à la fenêtre principale. Installez une version compatible de Codex depuis le Microsoft Store, choisissez **Sign in with ChatGPT** et terminez la connexion dans votre navigateur. Git est également nécessaire pour modifier le code.
2. Sélectionnez un dossier local avec **Add project**, puis cliquez sur **Enable director chat** pour dialoguer avec le responsable technique IA.
3. Décrivez votre objectif dans **New task → Discuss**. Vérifiez le plan et les documents à partager avant de cliquer sur **Start task**.

Vos instructions et les éléments dont vous autorisez le partage sont envoyés à OpenAI. Leur traitement peut être décompté du quota de votre compte. Retirez les données sensibles avant l’envoi. Les agents travaillent dans une copie Git isolée. L’application des modifications au dépôt d’origine et leur envoi vers GitHub nécessitent votre accord.

Avec [**New task → Record external work**](../../tour-en.md#external), vous pouvez ajouter un travail réalisé dans un autre outil à la liste des tâches à examiner. OMDC distingue les résultats fournis de ses propres vérifications et enregistre le rapport sans solliciter l’IA ni modifier le code d’origine.
