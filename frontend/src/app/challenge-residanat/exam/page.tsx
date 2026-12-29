'use client';
import { ExamRunner } from '@/components/ExamRunner';
import { RC_EXAM_KEY, RC_HOME, useFrench } from '../_lib';

// Même écran d'épreuve que les autres challenges ; à la fin, retour à l'accueil qui propose les autres épreuves
export default function ChallengeResidanatExamPage() {
  useFrench();
  return (
    <ExamRunner
      stateKey={RC_EXAM_KEY}
      homePath={() => RC_HOME}
      resultsPath={`${RC_HOME}/termine`}
      resultsNote={{ fr: 'Votre note s’affiche dès la soumission', ar: 'Votre note s’affiche dès la soumission' }}
    />
  );
}
